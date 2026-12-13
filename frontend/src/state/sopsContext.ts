import { createContext, useContext } from 'react'
import type { ApprovalDecisionSnapshot, Sop, ClosedReviewRequest } from '../data/mock/types'
import type { ApprovalSubmissionOptions } from '../lib/approval'
import type { ReviewAction } from '../lib/reviewFlow'
import type { InternalReviewOptions } from '../lib/internalReview'
import type { LoadStatus } from './useLoadAfterSignIn'

/**
 * What the author provides when uploading; the local store sets everything else.
 * A new SOP has no co-authors (they're added later from the SOP page).
 */
export type NewDraft = Pick<Sop, 'title' | 'departmentId' | 'description'> & { file: File }


export type SubmitOptions = InternalReviewOptions


/** Legacy resubmission overrides. Internal rounds restart their saved allocations without overrides. */
export interface ResubmitOptions {
  dueDate?: string
  note?: string
}

export interface SopsStore {
  /** Whether the SOPs have been read from the database for the signed-in user. */
  status: LoadStatus
  /** Only this identity's authorized SOP views (the directory further limits published access). */
  sops: Sop[]
  /** The signed-in reviewer's own closed requests on SOPs they can no longer read, for their notifications. */
  closedRequests: ClosedReviewRequest[]
  /** Creates a local draft and file preview by the current user; lost on reload. */
  addDraft: (draft: NewDraft) => Promise<Sop>

  // Actions by the current user (author or co-author). Each throws if not allowed.
  /** Main author: first submission from Draft, or a new version sent to the chosen reviewers. */
  submitForReview: (sopId: string, options: SubmitOptions) => Promise<void>
  /** Main Author: submit this reviewed version to its configured Quality Document Controller. */
  submitForApproval: (sopId: string, options: ApprovalSubmissionOptions) => void
  reviewAction: (sopId: string, action: ReviewAction) => void
  /** Reviewer: take the task (required before completing or returning it). */
  acceptInternalReview: (sopId: string, roundId: string, assignmentId: string) => Promise<void>
  /** Reviewer: turn the task down with a required reason. */
  declineInternalReview: (sopId: string, roundId: string, assignmentId: string, reason: string) => Promise<void>
  decideInternalReview: (sopId: string, roundId: string, assignmentId: string, decision: 'completed' | 'returned', text?: string) => Promise<void>
  /** Reviewer, while their request is accepted: a comment on the whole SOP, private until they decide. */
  addReviewComment: (sopId: string, assignmentId: string, text: string) => Promise<void>
  /** Reviewer: changes or deletes one of their comments, until they complete or return the review. */
  editReviewComment: (sopId: string, commentId: string, text: string) => Promise<void>
  deleteReviewComment: (sopId: string, commentId: string) => Promise<void>
  /** Main author: send the current version to more reviewers (reopens a settled round). */
  addInternalReviewers: (sopId: string, options: SubmitOptions) => Promise<void>
  /** Main author: remove a reviewer from the current round at any time, with a required reason. */
  removeInternalReviewer: (sopId: string, roundId: string, assignmentId: string, reason: string) => Promise<void>
  /** Main author: send an expired request to the same reviewer again, with a new response deadline. */
  resendInternalReview: (sopId: string, assignmentId: string) => Promise<void>
  changeReviewDeadline: (sopId: string, roundId: string, assignmentId: string, days: number) => Promise<void>
  /** Reviewer, while accepted: asks for a later review deadline (a working day), with a reason. */
  requestReviewExtension: (sopId: string, assignmentId: string, dueDate: string, reason: string) => Promise<void>
  /** Main author: accepts an extension request (the deadline moves to it), or rejects it with a justification. */
  acceptReviewExtension: (sopId: string, extensionId: string) => Promise<void>
  rejectReviewExtension: (sopId: string, extensionId: string, justification: string) => Promise<void>
  /** Main author: legacy resubmission with an optional new date and comments (internal reviews use submitForReview). */
  resubmit: (sopId: string, options?: ResubmitOptions) => void
  /** Uploads the file as the next version (Draft or Returned). It isn't checked until someone runs a compliance check. */
  uploadVersion: (sopId: string, file: File) => Promise<void>
  /** Main author or its uploader: deletes a version (Draft or Returned; at least one remains). */
  deleteVersion: (sopId: string, version: string) => Promise<void>
  /**
   * Main author: permanently deletes an SOP in New SOPs or In Progress, with its rows and files,
   * and a required justification. It is gone from this tab at once and never read back.
   * Throws a SopDeleteError when refused.
   */
  deleteSop: (sopId: string, reason: string) => Promise<void>
  /** Author or co-author: replies to the latest round's comments. */
  /** `requestId`: the reviewer's request a comments dialog responds to (only used while PER_REVIEWER_RESPONSE_ACTIVE is on). */
  addResponse: (sopId: string, text: string, requestId?: string) => Promise<void>
  /** Main author: adds one or more co-authors in a single update (all or none). */
  addCoAuthors: (sopId: string, userIds: string[]) => Promise<void>
  /** Main author: removes a co-author. */
  removeCoAuthor: (sopId: string, userId: string) => Promise<void>
  /**
   * Main author: changes the title and description (SOP Details) any time before the SOP is published.
   * Nothing else changes (status, reviewers, decisions and files stay as they are).
   */
  updateDetails: (sopId: string, details: { title: string; description: string }) => Promise<void>
  /**
   * Runs a compliance check of the current version (PBI 4, 29). It is "running"
   * for a moment, then saves its report. Refused if a check is already running.
   */
  runCheck: (sopId: string) => Promise<void>

  // Per-person reviewer and approver decisions (the review page, and the development-only
  // demo panel). Complete review and Approve take an optional comment.
  completeReview: (sopId: string, reviewerId: string, text?: string) => void
  returnAsReviewer: (sopId: string, reviewerId: string, text: string) => void
  /** Cross-department routing (PBI 23); pending: reviewer assignment is Author-controlled, so this always refuses. */
  routeToReviewer: (sopId: string, reviewerId: string, newReviewerId: string, note?: string) => void
  approveAs: (sopId: string, approverId: string, text?: string, snapshot?: ApprovalDecisionSnapshot) => void
  returnAsApprover: (sopId: string, approverId: string, text: string, snapshot?: ApprovalDecisionSnapshot) => void
  publishAs: (sopId: string, approverId: string, snapshot?: ApprovalDecisionSnapshot) => void

  /** DEVELOPMENT ONLY: move this SOP's due dates `days` earlier (to test Overdue). */
  shiftDueDates: (sopId: string, days: number) => void
  /** DEVELOPMENT ONLY: when on, the next compliance check started fails instead of completing (then it turns off). */
  failNextCheck: boolean
  setFailNextCheck: (on: boolean) => void
}

export const SopsContext = createContext<SopsStore | null>(null)

/** Access the SOPs store. Must be used inside <SopsProvider>. */
export function useSops(): SopsStore {
  const store = useContext(SopsContext)
  if (!store) throw new Error('useSops must be used inside <SopsProvider>')
  return store
}
