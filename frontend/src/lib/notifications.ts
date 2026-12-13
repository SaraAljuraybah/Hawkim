import type { ClosedReviewRequest, Sop, TimelineEvent, UserRequest } from '../data/mock/types'
import type { ExpiredInvitation } from '../services/invitations'
import { adminAdminPath, adminUserPath } from './routes'
import { isOpenDecision, latestAssignmentOf, latestAssignments, requestDeadline } from './internalReviewStatus'
import { mySopPath, reviewPath } from './routes'
import { reviewSopForUser } from './reviewAccess'
import { activeApprovalSubmission, currentDueAt, currentReviewer, isAuthorOrCoAuthor, reviewerDueAt } from './workflow'

/*
 * In-app notifications (PBI 31), derived from the data that already exists (SOP
 * timeline events, decisions, due dates and request decisions) instead of stored
 * copies. Only the read state is stored (see state/NotificationsProvider.tsx).
 * Pure functions.
 */

export type NotificationType =
  /** Review turn started: first submission, resubmission or sequential handoff. */
  | 'assigned-review'
  | 'internal-review-completed'
  /** Internal review requests: to the author (and co-authors), or to the reviewer concerned. */
  | 'review-declined'
  | 'review-withdrawn'
  | 'review-expired'
  | 'reviewer-removed'
  | 'review-completed'
  | 'review-returned'
  /** The author: a reviewer's accepted review passed its due date. */
  | 'review-overdue'
  /** Assigned to me: an approver, once every reviewer has completed. */
  | 'assigned-approval'
  /** Assigned to me: an approver, once every approver has approved. */
  | 'ready-to-publish'
  /** My SOP (author and co-authors). */
  | 'sop-returned'
  | 'sop-approved'
  | 'sop-published'
  /** The author or a co-author responded to my comments. */
  | 'response'
  /** The main author changed my review deadline. */
  | 'review-deadline-changed'
  | 'review-duration-changed'
  /** A reviewer asked for a later review deadline (the main author and co-authors). */
  | 'review-extension-requested'
  /** The main author rejected my extension request (accepted ones are review-deadline-changed). */
  | 'review-extension-rejected'
  /** My pending decision in the open stage. */
  | 'due-soon'
  | 'overdue'
  /** My request. */
  | 'request-approved'
  | 'request-rejected'
  /** Admins: an invitation I'm responsible for expired before the person activated their account. */
  | 'invitation-expired'

export interface AppNotification {
  /** Stable: the source (timeline event, due-date round or request) and the recipient. */
  id: string
  type: NotificationType
  /** ISO date and time it happened (for due notifications: when the threshold was crossed). */
  createdAt: string
  /** Where clicking it goes. */
  link: string
  // Parts of the text (the wording comes from the content file).
  sopId?: string
  sopCode?: string
  /** User-facing identifier; internal codes are retained only for existing contracts. */
  sopTitle?: string
  /** The SOP version the event was about. */
  version?: string
  /** Who acted (submitted, routed, returned). */
  actorId?: string
  /** assigned-review: how it reached them. */
  via?: 'submitted' | 'resubmitted' | 'resent' | 'routed' | 'handoff'
  /** due-soon / overdue: the stage, and its due date. */
  stage?: 'review' | 'approval'
  /** Internal review due-soon: accepting or declining (response), or finishing the review. */
  phase?: 'response' | 'review'
  dueAt?: string
  /** A decline or removal reason. */
  reason?: string
  /** review-duration-changed: the new review duration, in working days. */
  reviewDurationDays?: number
  /** review-withdrawn and review-expired: whether the user is the reviewer whose request it was (otherwise the author). */
  forReviewer?: boolean
  /** review-withdrawn: withdrawn because the main author deleted the SOP (`reason` is their justification). */
  sopDeleted?: boolean
  /** review-expired: nobody has acted on it yet, so it stays unread however old it is. */
  unresolved?: boolean
  /** Request notifications. */
  request?: Pick<UserRequest, 'title' | 'type' | 'departmentId'>
  /** invitation-expired: who it was for (the notification offers Resend invitation). */
  invitation?: Pick<ExpiredInvitation, 'userId' | 'name' | 'email' | 'expiredAt'>
}

const REVIEWS_PATH = '/reviews'

/** Due-soon starts this long before the due date. */
export const DUE_SOON_MS = 24 * 60 * 60 * 1000

/** The notification types that are never counted as read just because they're old. */
export function isDueNotification(type: NotificationType): boolean {
  return type === 'due-soon' || type === 'overdue' || type === 'review-overdue'
}

/** The reviewer of an internal review request named by a timeline event. */
function requestReviewer(sop: Sop, event: TimelineEvent): string | undefined {
  return sop.internalReviewRounds?.flatMap((round) => round.assignments).find((assignment) => assignment.id === event.reviewAssignmentId)?.userId
}

/** The expired request is still the reviewer's latest one in the current version's review. */
function isUnresolvedExpiry(sop: Sop, event: TimelineEvent): boolean {
  const round = sop.internalReviewRounds?.at(-1)
  const request = round?.assignments.find((assignment) => assignment.id === event.reviewAssignmentId)
  return sop.status === 'in-review' && round?.version === sop.version && request?.decision === 'expired' && latestAssignmentOf(round, request.userId) === request
}

/**
 * A reviewer who lost access (an other-department reviewer), or whose request was withdrawn because the
 * SOP was deleted: the SOP can't be read, so its timeline can't tell them.
 */
function fromClosedRequest(request: ClosedReviewRequest, userId: string): AppNotification[] {
  const base = { id: `closed:${request.id}:${userId}`, createdAt: request.closedAt, sopTitle: request.sopTitle, version: request.version, forReviewer: true, link: REVIEWS_PATH }
  if (request.sopDeleted && request.status === 'withdrawn') return [{ ...base, type: 'review-withdrawn', sopDeleted: true, reason: request.reason }]
  if (request.status === 'expired') return [{ ...base, type: 'review-expired', unresolved: true }]
  if (request.status === 'removed') return [{ ...base, type: 'reviewer-removed', reason: request.reason }]
  return []
}

function fromEvent(sop: Sop, event: TimelineEvent, userId: string): AppNotification | undefined {
  const base = {
    id: `${event.id}:${userId}`,
    createdAt: event.createdAt,
    sopId: sop.id,
    sopCode: sop.code, sopTitle: sop.title,
    version: event.version,
    actorId: event.actorId,
  }
  const isRecipient = !!event.recipientIds?.includes(userId) && event.actorId !== userId
  const isWriter = isAuthorOrCoAuthor(sop, userId)
  switch (event.type) {
    case 'internal-review-completed':
      return isRecipient ? { ...base, type: 'internal-review-completed', link: mySopPath(sop.id) } : undefined
    // Internal review requests: the author and co-authors hear about declines and returns, the author
    // about each completion, the reviewer about a removal, and both about an expiry.
    case 'review-declined':
      return isRecipient ? { ...base, type: 'review-declined', reason: event.note, link: mySopPath(sop.id) } : undefined
    case 'review-changes-requested':
      return isRecipient ? { ...base, type: 'review-returned', link: mySopPath(sop.id) } : undefined
    case 'reviewer-removed':
      return isRecipient ? { ...base, type: 'reviewer-removed', reason: event.note, link: reviewPath(sop.id) } : undefined
    case 'review-withdrawn': {
      if (!isRecipient) return undefined
      const reviewerId = requestReviewer(sop, event)
      const forReviewer = reviewerId === userId
      return { ...base, actorId: reviewerId, type: 'review-withdrawn', forReviewer, link: forReviewer ? reviewPath(sop.id) : mySopPath(sop.id) }
    }
    case 'review-expired': {
      if (!isRecipient) return undefined
      const reviewerId = requestReviewer(sop, event)
      const forReviewer = reviewerId === userId
      return { ...base, actorId: reviewerId, type: 'review-expired', forReviewer, unresolved: isUnresolvedExpiry(sop, event), link: forReviewer ? reviewPath(sop.id) : mySopPath(sop.id) }
    }
    case 'review-request-resent':
      return isRecipient ? { ...base, type: 'assigned-review', via: 'resent', link: reviewPath(sop.id) } : undefined
    case 'submitted':
    case 'resubmitted':
      if (event.reviewRoundId) {
        const round = sop.internalReviewRounds?.find((item) => item.id === event.reviewRoundId)
        const assignment = latestAssignmentOf(round, userId)
        return isRecipient && assignment
          ? { ...base, type: 'assigned-review', via: event.type, link: reviewPath(sop.id) } : undefined
      }
      // Old sample submission events may still list the entire queue.
      return isRecipient && sop.reviewers[0]?.userId === userId
        ? { ...base, type: 'assigned-review', via: event.type, link: reviewPath(sop.id) }
        : undefined
    case 'routed':
      // Joining the queue is not an actionable assignment; the handoff notifies them.
      return undefined
    case 'review-completed':
      // An internal reviewer finished: the author is told each time.
      if (event.reviewRoundId) return isRecipient ? { ...base, type: 'review-completed', link: mySopPath(sop.id) } : undefined
      return isRecipient ? { ...base, type: 'assigned-review', via: 'handoff', link: reviewPath(sop.id) } : undefined
    case 'review-assigned':
    case 'review-returned':
      return isRecipient ? { ...base, type: 'assigned-review', via: 'handoff', link: reviewPath(sop.id) } : undefined
    case 'submitted-for-approval':
      return isRecipient && sop.approvalSubmissions?.some((submission) => submission.id === event.approvalSubmissionId && submission.version === event.version && submission.approverId === userId)
        ? { ...base, type: 'assigned-approval', link: reviewPath(sop.id) } : undefined
    case 'forwarded-to-approver':
      return isRecipient ? { ...base, type: 'assigned-approval', link: reviewPath(sop.id) } : undefined
    case 'approved':
      // Every approver can now publish; the author and co-authors learn it was approved.
      if (sop.approvers.some((person) => person.userId === userId)) {
        return { ...base, type: 'ready-to-publish', link: reviewPath(sop.id) }
      }
      return isWriter ? { ...base, type: 'sop-approved', link: mySopPath(sop.id) } : undefined
    case 'returned':
      return isRecipient ? { ...base, type: 'sop-returned', link: mySopPath(sop.id) } : undefined
    case 'response':
      return isRecipient ? { ...base, type: 'response', link: reviewPath(sop.id) } : undefined
    case 'review-deadline-changed':
      return isRecipient ? { ...base, type: 'review-deadline-changed', dueAt: event.newReviewDueAt, link: reviewPath(sop.id) } : undefined
    case 'review-duration-changed':
      return isRecipient ? { ...base, type: 'review-duration-changed', reviewDurationDays: event.newReviewDurationDays, link: reviewPath(sop.id) } : undefined
    case 'published':
      return isWriter && event.actorId !== userId ? { ...base, type: 'sop-published', link: mySopPath(sop.id) } : undefined
    default:
      return undefined
  }
}

/**
 * "Due soon" (within 24 hours) or "overdue" for a user with a pending decision in the
 * SOP's open stage (only the current reviewer), using their own deadline. One per person per stage
 * round: review uses the latest submission, approval its latest due-date event. A resubmission
 * (a new round) can notify again, while moving the clock doesn't duplicate it.
 * Once overdue, the due-soon notification is no longer listed.
 */
function dueNotification(sop: Sop, userId: string, now: number): AppNotification | undefined {
  const internalRound = sop.internalReviewRounds?.at(-1)
  if (internalRound && sop.status === 'in-review' && !sop.reviewFlow) {
    const assignment = latestAssignmentOf(internalRound, userId)
    if (internalRound.status !== 'open' || internalRound.version !== sop.version || !assignment || !isOpenDecision(assignment.decision)) return undefined
    const dueAt = reviewerDueAt(sop, assignment)
    if (!dueAt) return undefined
    // Responding and reviewing are separate reminders: accepting can notify again.
    return internalDeadline(sop, internalRound.id + ':' + assignment.id, dueAt, userId, now, assignment.acceptedAt ? 'review' : 'response')
  }
  const stage = sop.status === 'in-review' ? 'review' : sop.status === 'in-approval' ? 'approval' : undefined
  if (!stage) return undefined
  if (stage === 'approval' && sop.approvalSubmissions?.length && !activeApprovalSubmission(sop)) return undefined
  const people = stage === 'review' ? [currentReviewer(sop)].filter((person) => person !== undefined) : sop.approvers
  if (!people.some((person) => person.userId === userId && person.decision === 'pending')) return undefined
  const dueAt = currentDueAt(sop)
  if (!dueAt) return undefined
  const due = new Date(dueAt).getTime()
  const round =
    [...sop.timeline].reverse().find((event) => stage === 'review'
      ? event.type === 'submitted' || event.type === 'resubmitted'
      : event.type === 'stage-due-date-set' && event.stage === stage)?.id ??
    `${sop.id}-${stage}-${sop.version}`
  const base = { sopId: sop.id, sopCode: sop.code, sopTitle: sop.title, version: sop.version, stage, dueAt, link: reviewPath(sop.id) } as const
  if (now >= due) return { ...base, id: `overdue:${round}:${userId}`, type: 'overdue', createdAt: dueAt }
  if (due - now <= DUE_SOON_MS) {
    return { ...base, id: `due-soon:${round}:${userId}`, type: 'due-soon', createdAt: new Date(due - DUE_SOON_MS).toISOString() }
  }
  return undefined
}

/**
 * A reviewer's reminder for their own request, with a stable identity per request and phase.
 * A passed response due date expires the request instead, so only a review can be overdue.
 * A changed review deadline is a new reminder: the old one may have been read.
 */
function internalDeadline(sop: Sop, requestKey: string, dueAt: string, userId: string, now: number, phase: 'response' | 'review'): AppNotification | undefined {
  const due = new Date(dueAt).getTime()
  const key = requestKey + ':' + phase + ':' + userId + (phase === 'review' ? ':' + dueAt : '')
  const base = { sopId: sop.id, sopCode: sop.code, sopTitle: sop.title, version: sop.version, stage: 'review' as const, phase, dueAt, link: reviewPath(sop.id) }
  if (now >= due) return phase === 'review' ? { ...base, id: 'overdue:' + key, type: 'overdue', createdAt: dueAt } : undefined
  if (due - now <= DUE_SOON_MS) return { ...base, id: 'due-soon:' + key, type: 'due-soon', createdAt: new Date(due - DUE_SOON_MS).toISOString() }
  return undefined
}

/** The main author: each accepted review that passed its due date (it is only marked overdue). */
function authorOverdue(sop: Sop, userId: string, now: number): AppNotification[] {
  const round = sop.internalReviewRounds?.at(-1)
  if (sop.reviewFlow || sop.authorId !== userId || sop.status !== 'in-review' || round?.status !== 'open' || round.version !== sop.version) return []
  return latestAssignments(round).flatMap((assignment): AppNotification[] => {
    const deadline = assignment.decision === 'accepted' ? requestDeadline(assignment) : undefined
    if (!deadline || new Date(deadline.dueAt).getTime() > now) return []
    return [{ id: `review-overdue:${assignment.id}:${userId}:${deadline.dueAt}`, type: 'review-overdue', createdAt: deadline.dueAt, link: mySopPath(sop.id),
      sopId: sop.id, sopCode: sop.code, sopTitle: sop.title, version: sop.version, actorId: assignment.userId, dueAt: deadline.dueAt }]
  })
}

/**
 * An Admin's expired invitations (only those they are notified of, from the database). Each sending has
 * its own id, so a resent link that expires again is a new, unread notification. Unresolved: it stays
 * unread until it is opened or marked read, and stays listed until resent, activated or deleted.
 */
export function invitationNotifications(userId: string, invitations: ExpiredInvitation[]): AppNotification[] {
  return invitations.map((invitation) => ({
    id: `invitation:${invitation.userId}:${invitation.sentAt}:${userId}`,
    type: 'invitation-expired',
    createdAt: invitation.expiredAt,
    link: invitation.kind === 'admin' ? adminAdminPath(invitation.userId) : adminUserPath(invitation.userId),
    unresolved: true,
    invitation: { userId: invitation.userId, name: invitation.name, email: invitation.email, expiredAt: invitation.expiredAt },
  }))
}

/**
 * Extension requests (PBI 31/32), from their rows: the main author and co-authors hear about each new
 * request (unread while it waits for the main author's answer), and the reviewer about a rejection, with
 * the justification. An accepted request moves the deadline, which notifies as review-deadline-changed.
 */
function extensionNotifications(sop: Sop, userId: string): AppNotification[] {
  const base = { sopId: sop.id, sopCode: sop.code, sopTitle: sop.title }
  return (sop.internalReviewRounds ?? []).flatMap((round) => round.assignments.flatMap((assignment) =>
    (assignment.extensionRequests ?? []).flatMap((extension): AppNotification[] => {
      const result: AppNotification[] = []
      if (assignment.userId !== userId && isAuthorOrCoAuthor(sop, userId)) {
        result.push({ ...base, id: `extension:${extension.id}:requested:${userId}`, type: 'review-extension-requested', createdAt: extension.createdAt,
          version: round.version, actorId: assignment.userId, dueAt: extension.requestedDueAt, reason: extension.reason, link: mySopPath(sop.id),
          ...(extension.status === 'pending' && sop.authorId === userId ? { unresolved: true } : {}) })
      }
      if (assignment.userId === userId && extension.status === 'rejected' && extension.decidedAt) {
        result.push({ ...base, id: `extension:${extension.id}:rejected:${userId}`, type: 'review-extension-rejected', createdAt: extension.decidedAt,
          version: round.version, actorId: extension.decidedById, dueAt: extension.requestedDueAt, reason: extension.justification, link: reviewPath(sop.id) })
      }
      return result
    })))
}

/** Every notification for the user, newest first. */
export function deriveNotifications(
  userId: string,
  { sops, requests, now, closedRequests = [], invitations = [] }: {
    sops: Sop[]; requests: UserRequest[]; now: number; closedRequests?: ClosedReviewRequest[]
    /** Admins only: their expired invitations. */
    invitations?: ExpiredInvitation[]
  },
): AppNotification[] {
  const notifications: AppNotification[] = [
    ...closedRequests.flatMap((request) => fromClosedRequest(request, userId)),
    ...invitationNotifications(userId, invitations),
  ]
  for (const sop of sops) {
    for (const event of sop.timeline) {
      const notification = fromEvent(sop, event, userId)
      if (notification) notifications.push(notification)
    }
    notifications.push(...extensionNotifications(sop, userId))
    // A version-scoped frontend projection may look open at its historical
    // version. Keep its audit notifications, but never restart active reminders.
    if (reviewSopForUser(sop, userId)?.historical) continue
    const due = dueNotification(sop, userId, now)
    if (due) notifications.push(due)
    notifications.push(...authorOverdue(sop, userId, now))
  }
  for (const request of requests) {
    if (request.requesterId !== userId || !request.decidedAt) continue
    if (request.status !== 'approved' && request.status !== 'rejected') continue
    notifications.push({
      id: `${request.id}:${request.status}:${userId}`,
      type: request.status === 'approved' ? 'request-approved' : 'request-rejected',
      createdAt: request.decidedAt,
      link: '/requests',
      request: { title: request.title, type: request.type, departmentId: request.departmentId },
    })
  }
  // Newest first. ISO dates with different offsets don't sort as strings, so compare
  // times; at the same moment, the later one in timeline order counts as newer.
  return notifications
    .map((notification, index) => ({ notification, index, time: new Date(notification.createdAt).getTime() }))
    .sort((a, b) => b.time - a.time || b.index - a.index)
    .map((item) => item.notification)
}

/**
 * Read: opened or marked as read, or it happened before this app session started
 * (the sample history), except due-soon, overdue and an expired request nobody has acted on yet,
 * which stay unread until opened.
 */
export function isRead(notification: AppNotification, readIds: ReadonlySet<string>, sessionStartedAt: number): boolean {
  if (readIds.has(notification.id)) return true
  return !isDueNotification(notification.type) && !notification.unresolved && new Date(notification.createdAt).getTime() < sessionStartedAt
}
