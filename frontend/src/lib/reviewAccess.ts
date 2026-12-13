import type { Sop, User } from '../data/mock/types'
import { projectReviewers } from './internalReviewStatus'
import { isApprover, isReviewer } from './workflow'

/**
 * Frontend-only provenance, never a persisted model field. Enumerable symbols
 * survive object spreads but are omitted from JSON/database payloads. A second
 * projection must not make a historical version appear current again.
 */
const HISTORICAL_REVIEW_PROJECTION = Symbol('hawkim.historical-review-projection')
type ReviewProjection = Sop & { [HISTORICAL_REVIEW_PROJECTION]?: true }

/**
 * A reviewer whose latest request on the SOP was declined, removed, expired or withdrawn, whatever their
 * department: they lose the SOP until they are asked again (reviewer_lost_access).
 */
export function reviewerLostAccess(sop: Pick<Sop, 'internalReviewRounds'>, user: Pick<User, 'id'>): boolean {
  const latest = sop.internalReviewRounds?.flatMap((round) => round.assignments).filter((request) => request.userId === user.id).at(-1)
  return latest?.decision === 'declined' || latest?.decision === 'removed' || latest?.decision === 'expired' || latest?.decision === 'withdrawn'
}

/**
 * Whether the reviewer can open this version's file (can_view_version): only with a request in its
 * round that is accepted, or after they completed or returned it. A pending reviewer sees the SOP's
 * details and their request, not the file. Anyone who isn't an internal reviewer of the version: true.
 */
export function reviewerCanOpenFile(sop: Pick<Sop, 'internalReviewRounds'>, userId: string, version: string): boolean {
  const own = (sop.internalReviewRounds ?? []).filter((round) => round.version === version).flatMap((round) => round.assignments).filter((request) => request.userId === userId)
  if (!own.length) return true
  return own.some((request) => request.decision === 'accepted' || request.decision === 'completed' || request.decision === 'returned')
}

/**
 * A reviewer's comments (can_read_reviewer_comment): their writer reads them; the main author and
 * co-authors once that review was completed or returned; nobody else (other reviewers never).
 */
export function withoutPrivateReviewComments(sop: Sop, userId: string): Sop {
  const decided = new Set((sop.internalReviewRounds ?? []).flatMap((round) => round.assignments)
    .filter((request) => [request.decision, request.decisionBeforeRemoval].some((decision) => decision === 'completed' || decision === 'returned'))
    .map((request) => request.id))
  const authoring = sop.authorId === userId || sop.coAuthorIds.includes(userId)
  const hidden = (comment: Sop['comments'][number]) => comment.role === 'reviewer' && !!comment.reviewAssignmentId
    && comment.authorUserId !== userId && !(authoring && decided.has(comment.reviewAssignmentId))
  return sop.comments.some(hidden) ? { ...sop, comments: sop.comments.filter((comment) => !hidden(comment)) } : sop
}

/** A reviewer-facing view; historical membership never authorizes a newer file. */
export function reviewSopForUser(sop: Sop, userId: string): { sop: Sop; historical: boolean } | undefined {
  const approvalHistory = sop.approvalSubmissions?.filter((submission) => submission.approverId === userId) ?? []
  if (!isReviewer(sop, userId) && !isApprover(sop, userId) && !approvalHistory.length) return undefined
  const rounds = sop.internalReviewRounds
  // Preserve existing legacy and assigned-approver access rules.
  if (!sop.approvalSubmissions?.length && (!rounds?.length || isApprover(sop, userId))) return { sop, historical: !!(sop as ReviewProjection)[HISTORICAL_REVIEW_PROJECTION] }

  const allowed = new Set((rounds ?? []).filter((round) => round.assignments.some((person) => person.userId === userId)).map((round) => round.version))
  for (const submission of approvalHistory) allowed.add(submission.version)
  // A subsequent review plan may have its own assignments, separate from internal history.
  if (sop.reviewers.some((current) => current.userId === userId && !(rounds ?? []).some((round) => round.assignments.some((person) => 'id' in current && person.id === current.id)))) allowed.add(sop.version)
  const deleted = new Set(sop.versions.filter((version) => version.deletedAt).map((version) => version.version))
  const visible = (version: string) => allowed.has(version) && !deleted.has(version)
  const versions = sop.versions.filter((version) => visible(version.version))
  const version = visible(sop.version) ? sop.version : versions.at(-1)?.version
  if (!version) return undefined
  const historical = version !== sop.version || !!(sop as ReviewProjection)[HISTORICAL_REVIEW_PROJECTION]
  const file = versions.find((item) => item.version === version)
  if (historical && !file) return undefined
  const visibleRounds = (rounds ?? []).filter((round) => visible(round.version))
  const round = visibleRounds.filter((item) => item.version === version).at(-1)
  const approval = approvalHistory.filter((submission) => submission.version === version).at(-1)
  const result: { historical: boolean; sop: Sop } = {
    historical,
    sop: {
      ...sop,
      version,
      versions,
      complianceChecks: sop.complianceChecks.filter((check) => visible(check.version)),
      comments: sop.comments.filter((comment) => visible(comment.version)),
      // A response stays with the reviewer it's addressed to: older ones were saved on the current version.
      timeline: sop.timeline.filter((event) => visible(event.version) || (event.type === 'response' && !!event.recipientIds?.includes(userId))),
      internalReviewRounds: visibleRounds,
      approvalSubmissions: sop.approvalSubmissions?.filter((submission) => visible(submission.version)),
      externalReviewGate: sop.externalReviewGate && visible(sop.externalReviewGate.version) ? sop.externalReviewGate : undefined,
      ...(historical ? {
        fileName: file!.fileName,
        fileType: file!.fileType,
        fileUrl: file!.fileUrl,
        status: approval ? approval.status === 'pending' ? 'in-approval' as const : approval.status : 'in-review' as const,
        reviewers: round ? projectReviewers(round) : [],
        approvers: approval ? [{ userId, version, decision: approval.status === 'pending' ? 'pending' as const : approval.status === 'returned' ? 'returned' as const : 'approved' as const, decidedAt: approval.decidedAt }] : [],
        reviewFlow: undefined,
        reviewDueDays: round?.assignedDueDays ?? undefined,
        reviewDueAt: round?.dueDate ? new Date(round.dueDate + 'T23:59:59.999').toISOString() : undefined,
        approvalDueAt: undefined,
        approvalDueDays: undefined,
      } : {}),
    },
  }
  if (historical) Object.assign(result.sop, { [HISTORICAL_REVIEW_PROJECTION]: true })
  return result
}
