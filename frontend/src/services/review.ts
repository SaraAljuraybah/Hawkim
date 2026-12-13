/*
 * The internal review actions in the database (see supabase/migrations/). Each one checks
 * who may act and the rules of lib/internalReview.ts again, and writes its timeline events.
 * Rounds, requests and comments are read with each SOP (services/sops.ts).
 */

import type { ClosedReviewRequest, InternalReviewDecision } from '../data/mock/types'
import type { InternalReviewOptions } from '../lib/internalReview'
import { isValidReviewDuration, RequestExpiredError, RequestNotResendableError, ReviewerOrderError, ReviewExtensionError, type ReviewExtensionProblem } from '../lib/internalReviewStatus'
import { ReviewDeadlineUnavailableError } from '../lib/reviewDeadline'
import { ResponseNotAvailableError } from '../lib/reviewRequestRows'
import { SUBMIT_COMMENT_MAX } from '../lib/workflow'
import { supabase } from './supabase'

/** The hint respond_to_comments raises when a request can't receive a response. */
export const RESPONSE_NOT_AVAILABLE_HINT = 'response-not-available'

/** The hint change_review_deadline raises when the request can't be changed any more. */
export const REVIEW_DEADLINE_UNAVAILABLE_HINT = 'review-deadline-unavailable'

/** The hint the reviewer's actions raise when their request has expired. */
export const REQUEST_EXPIRED_HINT = 'request-expired'

/** The hint resend_review_request raises when the request can't be sent again. */
export const REQUEST_NOT_RESENDABLE_HINT = 'request-not-resendable'

/** The hints when the department of a reviewer isn't allowed yet. */
export const HOME_REVIEWERS_FIRST_HINT = 'home-reviewers-first'
export const HOME_REVIEWER_MUST_FINISH_HINT = 'home-reviewer-must-finish'

/** The hints the extension functions raise (20261213130000), and what each means. */
export const REVIEW_EXTENSION_HINTS: Record<string, ReviewExtensionProblem> = {
  'extension-open': 'open',
  'extension-date': 'date',
  'extension-closed': 'closed',
  'extension-not-later': 'not-later',
  'extension-unavailable': 'unavailable',
}

async function call(name: string, args: Record<string, unknown>): Promise<unknown> {
  const { data, error } = await supabase().rpc(name, args)
  if (error?.hint === REQUEST_EXPIRED_HINT) throw new RequestExpiredError(error.message)
  if (error?.hint === REQUEST_NOT_RESENDABLE_HINT) throw new RequestNotResendableError(error.message)
  if (error?.hint === HOME_REVIEWERS_FIRST_HINT) throw new ReviewerOrderError('first-send', error.message)
  if (error?.hint === HOME_REVIEWER_MUST_FINISH_HINT) throw new ReviewerOrderError('must-finish', error.message)
  const extensionProblem = error?.hint ? REVIEW_EXTENSION_HINTS[error.hint] : undefined
  if (error && extensionProblem) throw new ReviewExtensionError(extensionProblem, error.message)
  if (error) throw new Error(error.message)
  return data
}

/** The options as the database functions take them (blank ones as null). */
function options(o: InternalReviewOptions) {
  if (!isValidReviewDuration(o.reviewDurationDays)) throw new Error('The review duration must be from 1 to 3,650 working days')
  if ((o.note?.trim().length ?? 0) > SUBMIT_COMMENT_MAX) throw new Error('The review request comments are too long')
  return {
    p_reviewer_ids: o.reviewerIds,
    p_response_due_date: o.responseDueDate || null,
    p_review_duration_days: o.reviewDurationDays ?? null,
    p_note: o.note?.trim() || null,
  }
}

/** Main author: the first submission from Draft, or a new version as a new round. */
export async function submitReview(sopId: string, o: InternalReviewOptions): Promise<void> {
  await call('submit_for_review', { p_sop_id: sopId, ...options(o) })
}

/** Main author: sends the current version to more reviewers. */
export async function addReviewers(sopId: string, o: InternalReviewOptions): Promise<void> {
  await call('add_reviewers', { p_sop_id: sopId, ...options(o) })
}

/** Main author: removes a reviewer from the current round, with a reason. */
export async function removeReviewer(requestId: string, reason: string): Promise<void> {
  await call('remove_reviewer', { p_request_id: requestId, p_reason: reason })
}

/** Main author: sends an expired request to the same reviewer again, as a new request. */
export async function resendReviewRequest(requestId: string): Promise<void> {
  await call('resend_review_request', { p_request_id: requestId })
}

/** Main author: changes a reviewer's review deadline, to a number of working days from their acceptance. */
export async function changeReviewDeadline(requestId: string, days: number): Promise<void> {
  const { error } = await supabase().rpc('change_review_deadline', { p_request_id: requestId, p_review_duration_days: days })
  if (error?.hint === REVIEW_DEADLINE_UNAVAILABLE_HINT) throw new ReviewDeadlineUnavailableError(error.message)
  if (error) throw new Error(error.message)
}

/** Reviewer: takes the task. */
export async function acceptReview(requestId: string): Promise<void> {
  await call('accept_review', { p_request_id: requestId })
}

/** Reviewer: turns the task down, with a reason. */
export async function declineReview(requestId: string, reason: string): Promise<void> {
  await call('decline_review', { p_request_id: requestId, p_reason: reason })
}

/** Reviewer, while their request is accepted: adds a comment on the whole SOP (only they read it until they decide). */
export async function addReviewComment(requestId: string, text: string): Promise<void> {
  await call('add_review_comment', { p_request_id: requestId, p_text: text })
}

/** Reviewer: changes one of their comments, until they complete or return the review. */
export async function editReviewComment(commentId: string, text: string): Promise<void> {
  await call('edit_review_comment', { p_comment_id: commentId, p_text: text })
}

/** Reviewer: deletes one of their comments, until they complete or return the review. */
export async function deleteReviewComment(commentId: string): Promise<void> {
  await call('delete_review_comment', { p_comment_id: commentId })
}

/** Reviewer, while accepted: asks for a later review deadline (a working day, YYYY-MM-DD), with a reason. */
export async function requestReviewExtension(requestId: string, dueDate: string, reason: string): Promise<void> {
  await call('request_review_extension', { p_request_id: requestId, p_due_date: dueDate, p_reason: reason })
}

/** Main author: accepts an extension request; the review deadline becomes the requested date. */
export async function acceptReviewExtension(extensionId: string): Promise<void> {
  await call('accept_review_extension', { p_extension_id: extensionId })
}

/** Main author: rejects an extension request, with a justification the reviewer reads. */
export async function rejectReviewExtension(extensionId: string, justification: string): Promise<void> {
  await call('reject_review_extension', { p_extension_id: extensionId, p_justification: justification })
}

/** Reviewer: completes the review (optional comments) or returns it (required comments). */
export async function decideReview(requestId: string, decision: 'completed' | 'returned', text: string | undefined): Promise<void> {
  await call('decide_review', { p_request_id: requestId, p_decision: decision, p_text: text?.trim() || null })
}

/** Author or co-author: replies to the latest comments, or only to the reviewer of `requestId`. */
export async function respondToComments(sopId: string, text: string, requestId?: string): Promise<void> {
  const { error } = await supabase().rpc('respond_to_comments', { p_sop_id: sopId, p_text: text, ...(requestId ? { p_request_id: requestId } : {}) })
  if (error?.hint === RESPONSE_NOT_AVAILABLE_HINT) throw new ResponseNotAvailableError(error.message)
  if (error) throw new Error(error.message)
}

/** The signed-in reviewer's own closed requests on SOPs they can no longer read. */
export async function fetchClosedReviewRequests(): Promise<ClosedReviewRequest[]> {
  const rows = await call('my_closed_review_requests', {}) as {
    request_id: string; sop_title: string; version: number; status: InternalReviewDecision; reason: string | null; closed_at: string
    /** Missing before 20261202120000_withdraw_review_requests_on_sop_delete.sql. */
    sop_deleted?: boolean | null
  }[] | null
  return (rows ?? []).map((row) => ({
    id: row.request_id, sopTitle: row.sop_title, version: String(row.version), status: row.status,
    closedAt: row.closed_at, ...(row.reason ? { reason: row.reason } : {}), ...(row.sop_deleted ? { sopDeleted: true } : {}),
  }))
}

/** Expires the SOP's requests whose response due date has ended (nothing happens when none are due). */
export async function expireDueRequests(sopId: string): Promise<void> {
  await call('expire_due_requests', { p_sop_id: sopId })
}
