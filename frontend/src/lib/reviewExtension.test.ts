import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Sop, User } from '../data/mock/types'
import {
  acceptInternalReview, acceptReviewExtension, canRequestExtension, currentInternalRound, decideInternalReview, lastAnsweredExtension,
  openExtension, openExtensions, rejectReviewExtension, removeInternalReviewer, requestReviewExtension, startInternalReview,
} from './internalReview'
import { latestAssignmentOf, requestDeadline } from './internalReviewStatus'
import { deriveNotifications } from './notifications'
import { previewExtensionDate, previewReviewDeadlineDate } from './reviewDeadline'
import { endOfRiyadhDay, isRiyadhWorkingDay, riyadhWorkingDaysBetween } from './riyadhWorkingDays'

vi.mock('./deadlinePolicy', () => ({ WORKING_DAY_DEADLINES_ACTIVE: true }))

function person(id: string, permissions: User['permissions'] = ['reviewer']): User {
  return { id, name: id, email: id + '@example.test', initials: 'TT', permissions, departmentId: 'home' }
}
const env = () => ({ users: [person('author', ['author', 'reviewer']), person('coauthor', ['author', 'reviewer']), person('a'), person('b')], departments: [{ id: 'home', name: 'Home', initials: 'HM', description: '', requiresComplianceCheck: true }] })
const check = { id: 'check-1', sopId: 'test', version: '1', status: 'completed' as const, startedAt: '2026-10-22T09:00:00Z', guideline: { name: 'GVP', version: '4.0' }, findings: [] }
function draft(): Sop {
  return { id: 'test', code: 'TEST', title: 'Test SOP', version: '1', departmentId: 'home', authorId: 'author', coAuthorIds: ['coauthor'], status: 'draft', lastUpdated: '2026-10-23', fileName: 'test.pdf', fileType: 'pdf', versions: [{ version: '1', fileName: 'test.pdf', fileType: 'pdf', uploadedAt: '2026-10-22T09:00:00Z' }], reviewers: [], approvers: [], comments: [], timeline: [], complianceChecks: [check] }
}
function task(sop: Sop, userId: string) { return latestAssignmentOf(currentInternalRound(sop), userId)! }
function accept(sop: Sop, userId: string) { return acceptInternalReview(sop, userId, currentInternalRound(sop)!.id, task(sop, userId).id, env()) }
/** Sent on Friday 23 October 2026 with five working days; a and b accept the same day: due Thursday 29 October. */
function accepted() { return accept(accept(startInternalReview(draft(), 'author', '4.0', { reviewerIds: ['a', 'b'], reviewDurationDays: 5 }, env()), 'a'), 'b') }
const ask = (sop: Sop, date = '2026-11-02', reason = 'Need more time', userId = 'a') => requestReviewExtension(sop, userId, task(sop, userId).id, date, reason, env())
const extensionOf = (sop: Sop, userId = 'a') => task(sop, userId).extensionRequests!.at(-1)!

beforeEach(() => { vi.useFakeTimers({ now: new Date('2026-10-23T12:00:00+03:00') }) })
afterEach(() => vi.useRealTimers())

describe('Riyadh working days between two dates', () => {
  it('counts Sunday to Thursday after the first date, up to the second', () => {
    expect(riyadhWorkingDaysBetween('2026-12-10', '2026-12-13')).toBe(1)
    expect(riyadhWorkingDaysBetween('2026-10-23', '2026-10-29')).toBe(5)
    expect(riyadhWorkingDaysBetween('2026-10-23', '2026-11-02')).toBe(7)
    expect(riyadhWorkingDaysBetween('2026-10-23', '2026-10-23')).toBe(0)
    expect(riyadhWorkingDaysBetween('2026-10-23', 'nope')).toBeUndefined()
    expect(isRiyadhWorkingDay('2026-10-30')).toBe(false)
    expect(isRiyadhWorkingDay('2026-11-01')).toBe(true)
  })
})

describe('Edit Review Deadline with a date (PBI 32)', () => {
  const request = { acceptedAt: '2026-10-23T09:00:00Z', reviewDueDate: '2026-10-29', reviewDueAt: endOfRiyadhDay('2026-10-29') }
  const now = new Date('2026-10-23T12:00:00+03:00')
  it('shows the working days from acceptance, which are saved', () => {
    expect(previewReviewDeadlineDate(request, '2026-11-02', now)).toMatchObject({ days: 7, dueAt: endOfRiyadhDay('2026-11-02'), shorter: false })
    expect(previewReviewDeadlineDate(request, '2026-10-27', now)).toMatchObject({ days: 3, shorter: true })
  })
  it('refuses weekends, the acceptance date, the current deadline and a passed date', () => {
    expect(previewReviewDeadlineDate(request, '2026-10-30', now).problem).toBe('weekend')
    expect(previewReviewDeadlineDate(request, '2026-10-22', now).problem).toBe('too-early')
    expect(previewReviewDeadlineDate(request, '2026-10-29', now).problem).toBe('unchanged')
    expect(previewReviewDeadlineDate(request, '2026-10-25', new Date('2026-10-27T12:00:00+03:00')).problem).toBe('past')
    expect(previewReviewDeadlineDate(request, '', now).problem).toBe('invalid')
    expect(previewReviewDeadlineDate(request, '2050-01-02', now).problem).toBe('too-far')
  })
})

describe('extension requests (PBI 31 and 32)', () => {
  it('a reviewer asks only while accepted, for a working day after their current deadline, with a reason', () => {
    const sent = startInternalReview(draft(), 'author', '4.0', { reviewerIds: ['a'], reviewDurationDays: 5 }, env())
    expect(() => ask(sent)).toThrow('Accept the review before asking for more time')
    const sop = accepted()
    expect(canRequestExtension(sop, currentInternalRound(sop)!, task(sop, 'a'))).toBe(true)
    expect(() => ask(sop, '2026-10-30')).toThrow('Choose a working day')
    expect(() => ask(sop, '2026-10-29')).toThrow('Choose a date after the current review deadline')
    expect(() => ask(sop, '2026-11-02', '   ')).toThrow('A reason of up to 1000 characters is required')
    expect(() => ask(sop, '2026-11-02', 'x'.repeat(1001))).toThrow('A reason of up to 1000 characters is required')
    expect(() => ask(sop, '2026-11-02', 'Mine', 'b')).not.toThrow()
    expect(() => requestReviewExtension(sop, 'b', task(sop, 'a').id, '2026-11-02', 'Not mine', env())).toThrow()
    expect(previewExtensionDate(task(sop, 'a'), '2026-11-02')).toEqual({ days: 7, dueAt: endOfRiyadhDay('2026-11-02') })
  })

  it('one open request at a time, shown to the main author', () => {
    const sop = ask(accepted(), '2026-11-02', '  Need more time  ')
    const round = currentInternalRound(sop)!
    expect(extensionOf(sop)).toMatchObject({ status: 'pending', reason: 'Need more time', requestedDueDate: '2026-11-02', previousReviewDueAt: endOfRiyadhDay('2026-10-29') })
    expect(openExtension(sop, round, task(sop, 'a'))).toBe(extensionOf(sop))
    expect(canRequestExtension(sop, round, task(sop, 'a'))).toBe(false)
    expect(() => ask(sop, '2026-11-03')).toThrow('You already asked for more time')
    expect(openExtensions(sop).map((item) => item.assignment.userId)).toEqual(['a'])
  })

  it('accepting moves the deadline exactly as Edit Review Deadline does, and notifies the reviewer', () => {
    const asked = ask(accepted())
    expect(() => acceptReviewExtension(asked, 'coauthor', extensionOf(asked).id, env())).toThrow('Only the active main Author')
    expect(() => acceptReviewExtension(asked, 'a', extensionOf(asked).id, env())).toThrow()
    const sop = acceptReviewExtension(asked, 'author', extensionOf(asked).id, env())
    expect(extensionOf(sop)).toMatchObject({ status: 'accepted', decidedById: 'author' })
    expect(task(sop, 'a')).toMatchObject({ reviewDueDate: '2026-11-02', reviewDueAt: endOfRiyadhDay('2026-11-02'), reviewDurationDays: 7 })
    expect(sop.timeline.at(-1)).toMatchObject({ type: 'review-deadline-changed', recipientIds: ['a'], previousReviewDueAt: endOfRiyadhDay('2026-10-29'), newReviewDueAt: endOfRiyadhDay('2026-11-02') })
    expect(openExtensions(sop)).toEqual([])
    expect(lastAnsweredExtension(task(sop, 'a'))?.status).toBe('accepted')
    // A new request is allowed once answered.
    expect(canRequestExtension(sop, currentInternalRound(sop)!, task(sop, 'a'))).toBe(true)
  })

  it('accepting is refused once the deadline is already on or after the requested date', () => {
    const asked = ask(accepted())
    const moved = { ...asked, internalReviewRounds: asked.internalReviewRounds!.map((round) => ({ ...round, assignments: round.assignments.map((item) =>
      item.userId === 'a' ? { ...item, reviewDueDate: '2026-11-03', reviewDueAt: endOfRiyadhDay('2026-11-03') } : item) })) }
    expect(() => acceptReviewExtension(moved, 'author', extensionOf(moved).id, env())).toThrow('already on or after the requested date')
  })

  it('rejecting needs a justification, keeps the deadline, and the reviewer reads it', () => {
    const asked = ask(accepted())
    expect(() => rejectReviewExtension(asked, 'author', extensionOf(asked).id, '  ', env())).toThrow('A justification of up to 1000 characters is required')
    expect(() => rejectReviewExtension(asked, 'coauthor', extensionOf(asked).id, 'No', env())).toThrow('Only the active main Author')
    const sop = rejectReviewExtension(asked, 'author', extensionOf(asked).id, '  The release date is fixed  ', env())
    expect(extensionOf(sop)).toMatchObject({ status: 'rejected', justification: 'The release date is fixed', decidedById: 'author' })
    expect(requestDeadline(task(sop, 'a'))?.dueAt).toBe(endOfRiyadhDay('2026-10-29'))
    expect(() => acceptReviewExtension(sop, 'author', extensionOf(sop).id, env())).toThrow('already answered or is no longer open')
  })

  it('an open request no longer counts once the review ends for it', () => {
    const asked = ask(accepted())
    const completed = decideInternalReview(asked, 'a', currentInternalRound(asked)!.id, task(asked, 'a').id, 'completed', undefined, env())
    expect(openExtensions(completed)).toEqual([])
    expect(() => acceptReviewExtension(completed, 'author', extensionOf(completed).id, env())).toThrow('already answered or is no longer open')
    const removed = removeInternalReviewer(asked, 'author', currentInternalRound(asked)!.id, task(asked, 'a').id, 'Not needed', env())
    expect(openExtensions(removed)).toEqual([])
  })

  it('notifies the main author and co-authors of a request, and the reviewer of a rejection', () => {
    const asked = ask(accepted())
    const now = Date.now()
    const forAuthor = deriveNotifications('author', { sops: [asked], requests: [], now }).filter((item) => item.type === 'review-extension-requested')
    expect(forAuthor).toEqual([expect.objectContaining({ actorId: 'a', dueAt: endOfRiyadhDay('2026-11-02'), reason: 'Need more time', unresolved: true })])
    const forCoauthor = deriveNotifications('coauthor', { sops: [asked], requests: [], now }).filter((item) => item.type === 'review-extension-requested')
    expect(forCoauthor).toHaveLength(1)
    expect(forCoauthor[0].unresolved).toBeUndefined()
    expect(deriveNotifications('b', { sops: [asked], requests: [], now }).some((item) => item.type.startsWith('review-extension'))).toBe(false)

    const rejected = rejectReviewExtension(asked, 'author', extensionOf(asked).id, 'Fixed date', env())
    const forReviewer = deriveNotifications('a', { sops: [rejected], requests: [], now }).filter((item) => item.type === 'review-extension-rejected')
    expect(forReviewer).toEqual([expect.objectContaining({ actorId: 'author', reason: 'Fixed date', link: '/reviews/test' })])
    expect(deriveNotifications('author', { sops: [rejected], requests: [], now }).find((item) => item.type === 'review-extension-requested')?.unresolved).toBeUndefined()

    const acceptedSop = acceptReviewExtension(asked, 'author', extensionOf(asked).id, env())
    expect(deriveNotifications('a', { sops: [acceptedSop], requests: [], now }).filter((item) => item.type === 'review-deadline-changed')).toHaveLength(1)
  })
})
