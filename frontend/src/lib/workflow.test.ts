import { afterEach, describe, expect, it, vi } from 'vitest'
import type { ComplianceCheck, InternalReviewDecision, InternalReviewRound, InternalReviewerAssignment, Sop, User } from '../data/mock/types'
import { currentCheck, hasCurrentCheck } from './compliance'
import {
  activeVersions,
  addCoAuthor,
  addCoAuthors,
  addResponse,
  approveAs,
  assertCanRunCheck,
  canResubmit,
  checkBlocker,
  commentForEvent,
  completeReview,
  currentDueAt,
  currentReviewer,
  pendingPeople,
  reviewerAssignedDays,
  reviewerDueAt,
  reviewerRemainingDays,
  shiftDueDates,
  daysFromToday,
  deleteVersion,
  deleteVersionBlocker,
  canDeleteLastVersion,
  isLastVersion,
  isReviewProtectedVersion,
  dueAtOfDate,
  dueDateRange,
  isOverdue,
  nextVersion,
  parseDueDate,
  publishAs,
  removeCoAuthor,
  resubmit,
  responseRecipients,
  returnAsApprover,
  returnAsReviewer,
  routeToReviewer,
  submitForReview,
  timelineRecipients,
  updateDetails,
  uploadVersion,
} from './workflow'

/*
 * People: Sara is the author and Reem her co-author. Noura and Faisal review;
 * Huda and Khalid approve.
 */
const SARA = 'sara'
const REEM = 'reem'
const NOURA = 'noura'
const FAISAL = 'faisal'
const HUDA = 'huda'
const KHALID = 'khalid'

const DAY_MS = 24 * 60 * 60 * 1000

/** The current GVP version. */
const GVP = '4.0'

afterEach(() => vi.useRealTimers())

/** A completed compliance check of this version (it doesn't have to pass). */
function completedCheck(version: string): ComplianceCheck {
  return {
    id: `chk-${version}`,
    sopId: 'sop-1',
    version,
    status: 'completed',
    startedAt: '2026-01-01T09:00:00Z',
    completedAt: '2026-01-01T09:00:03Z',
    guideline: { name: 'GVP', version: GVP },
    findings: [{ id: 'f1', requirementId: 'R1', result: 'conflict', justification: '' }],
  }
}

/** Sara's draft v1 (co-authored by Reem), already checked for compliance. */
function draft(overrides: Partial<Sop> = {}): Sop {
  return {
    id: 'sop-1',
    code: 'SOP-001',
    title: 'Test SOP',
    departmentId: 'information-technology',
    version: '1',
    status: 'draft',
    lastUpdated: '2026-01-01',
    authorId: SARA,
    coAuthorIds: [REEM],
    fileName: 'SOP-001.pdf',
    fileType: 'pdf',
    reviewers: [],
    approvers: [],
    versions: [{ version: '1', fileName: 'SOP-001.pdf', fileType: 'pdf', uploadedAt: '2026-01-01T08:00:00Z' }],
    comments: [],
    timeline: [],
    complianceChecks: [completedCheck('1')],
    ...overrides,
  }
}

/** Submitted to Noura and Faisal (reviewers) and Huda and Khalid (approvers), with 5 and 3 due days. */
function inReview(): Sop {
  return submitForReview(draft(), SARA, GVP, [NOURA, FAISAL], [HUDA, KHALID], 5, 3)
}

/** Both reviewers completed: In Approval. */
function inApproval(): Sop {
  return completeReview(completeReview(inReview(), NOURA), FAISAL)
}

const decisions = (people: { userId: string; decision: string }[]) =>
  Object.fromEntries(people.map((person) => [person.userId, person.decision]))

describe('submitting for review', () => {
  it.each([1, 499, 500])('preserves %i-character comments in legacy submission records', (length) => {
    const note = 'x'.repeat(length)
    const submitted = submitForReview(draft(), SARA, GVP, [NOURA], [HUDA], undefined, undefined, note)
    expect(submitted.timeline.at(-1)?.note).toBe(note)
  })

  it('rejects 501-character legacy submission comments without changing the SOP', () => {
    const source = draft(), before = structuredClone(source)
    expect(() => submitForReview(source, SARA, GVP, [NOURA], [HUDA], undefined, undefined, 'x'.repeat(501))).toThrow(/500/)
    expect(source).toEqual(before)
  })

  it('needs a completed compliance check of the current version (a failing result is fine)', () => {
    expect(() => submitForReview(draft({ complianceChecks: [] }), SARA, GVP, [NOURA], [HUDA], undefined, undefined)).toThrow(
      /compliance check/,
    )
    const running: ComplianceCheck = { ...completedCheck('1'), status: 'running', findings: [] }
    expect(() => submitForReview(draft({ complianceChecks: [running] }), SARA, GVP, [NOURA], [HUDA], undefined, undefined)).toThrow()
    const failed: ComplianceCheck = { ...completedCheck('1'), status: 'failed', findings: [] }
    expect(() => submitForReview(draft({ complianceChecks: [failed] }), SARA, GVP, [NOURA], [HUDA], undefined, undefined)).toThrow()
    // A check of an older version doesn't count.
    expect(() =>
      submitForReview(draft({ version: '2', complianceChecks: [completedCheck('1')] }), SARA, GVP, [NOURA], [HUDA], undefined, undefined),
    ).toThrow()

    const submitted = inReview()
    expect(submitted.status).toBe('in-review')
    expect(decisions(submitted.reviewers)).toEqual({ [NOURA]: 'pending', [FAISAL]: 'pending' })
    expect(decisions(submitted.approvers)).toEqual({ [HUDA]: 'pending', [KHALID]: 'pending' })
  })

  it('needs at least one reviewer and one approver', () => {
    expect(() => submitForReview(draft(), SARA, GVP, [], [HUDA], undefined, undefined)).toThrow()
    expect(() => submitForReview(draft(), SARA, GVP, [NOURA], [], undefined, undefined)).toThrow()
  })
})

describe('reviewers work one after another', () => {
  it('only lets the current reviewer (the first pending one) complete their review', () => {
    // Noura was assigned first, so it's her turn; Faisal's comes after.
    expect(() => completeReview(inReview(), FAISAL)).toThrow(/current reviewer/)
    expect(completeReview(inReview(), NOURA).status).toBe('in-review')
  })

  it('moves to In Approval only when ALL reviewers have completed', () => {
    const one = completeReview(inReview(), NOURA)
    expect(one.status).toBe('in-review')
    const both = completeReview(one, FAISAL)
    expect(both.status).toBe('in-approval')
  })

  it('goes back to the author as soon as the current reviewer returns it', () => {
    const returned = returnAsReviewer(inReview(), NOURA, 'Please add the retention period.')
    expect(returned.status).toBe('returned')
    expect(decisions(returned.reviewers)).toEqual({ [NOURA]: 'returned', [FAISAL]: 'pending' })
    expect(returned.comments.map((comment) => comment.text)).toEqual(['Please add the retention period.'])
  })

  it('also returns to the author when a later reviewer reaches their turn', () => {
    const returned = returnAsReviewer(completeReview(inReview(), NOURA), FAISAL, 'Please add the retention period.')
    expect(returned.status).toBe('returned')
    expect(decisions(returned.reviewers)).toEqual({ [NOURA]: 'completed', [FAISAL]: 'returned' })
    expect(returned.comments.map((comment) => comment.text)).toEqual(['Please add the retention period.'])
  })

  it('only lets the current reviewer return it', () => {
    // Faisal's turn hasn't come yet.
    expect(() => returnAsReviewer(inReview(), FAISAL, 'Fix.')).toThrow(/current reviewer/)
    // Once Noura has completed, her decision is made and it's Faisal's turn.
    const nouraDone = completeReview(inReview(), NOURA)
    expect(() => returnAsReviewer(nouraDone, NOURA, 'Fix.')).toThrow(/current reviewer/)
    expect(returnAsReviewer(nouraDone, FAISAL, 'Fix.').status).toBe('returned')
  })
})

describe('approvers work in parallel', () => {
  it('is Approved only when ALL approvers have approved, then any approver can publish', () => {
    const one = approveAs(inApproval(), HUDA)
    expect(one.status).toBe('in-approval')
    const both = approveAs(one, KHALID)
    expect(both.status).toBe('approved')
    expect(publishAs(both, KHALID).status).toBe('published')
  })

  it('goes back to the author as soon as ANY approver returns it', () => {
    const returned = returnAsApprover(approveAs(inApproval(), HUDA), KHALID, 'Wrong owner listed.')
    expect(returned.status).toBe('returned')
    expect(decisions(returned.approvers)).toEqual({ [HUDA]: 'approved', [KHALID]: 'returned' })
  })
})

describe('resubmitting', () => {
  /** Returned by Faisal, then a new version (v2) uploaded by co-author Reem and checked. */
  function readyToResubmit(): Sop {
    const returned = returnAsReviewer(completeReview(inReview(), NOURA), FAISAL, 'Fix section 4.')
    const updated = uploadVersion(returned, REEM, { fileName: 'SOP-001 v2.pdf', fileType: 'pdf' })
    return { ...updated, complianceChecks: [...updated.complianceChecks, completedCheck('2')] }
  }

  it('needs a new version uploaded since the return', () => {
    const returned = returnAsReviewer(inReview(), NOURA, 'Fix section 4.')
    expect(() => resubmit(returned, SARA, GVP)).toThrow(/new version/)
  })

  it('resets every decision, keeps the same people and clears every deadline', () => {
    const before = readyToResubmit()
    const again = resubmit(before, SARA, GVP)
    expect(again.status).toBe('in-review')
    expect(again.version).toBe('2')
    expect(decisions(again.reviewers)).toEqual({ [NOURA]: 'pending', [FAISAL]: 'pending' })
    expect(decisions(again.approvers)).toEqual({ [HUDA]: 'pending', [KHALID]: 'pending' })
    // The first submission's 5 review days and 3 approval days aren't reused.
    expect([again.reviewDueDays, again.approvalDueDays, again.reviewDueAt, again.approvalDueAt]).toEqual([undefined, undefined, undefined, undefined])
    expect(currentDueAt(again)).toBeUndefined()
    expect(again.timeline.at(-1)?.type).toBe('resubmitted')
  })

  it('gives only Reviewer 1 the optional new due date, and saves the comments', () => {
    vi.useFakeTimers({ now: new Date('2026-10-18T12:00:00+03:00') })
    const again = resubmit(readyToResubmit(), SARA, GVP, '  Fixed section 4.  ', '2026-10-23')
    expect(again.reviewers.map((p) => [p.userId, p.dueDate, p.assignedDueDays])).toEqual([
      [NOURA, '2026-10-23', 5],
      [FAISAL, undefined, null],
    ])
    expect(again.timeline.at(-1)).toMatchObject({ type: 'resubmitted', recipientIds: [NOURA], note: 'Fixed section 4.' })
    vi.useRealTimers()
  })

  it('accepts today and distant dates, rejects past/invalid dates and overlong comments', () => {
    vi.useFakeTimers({ now: new Date('2026-10-18T12:00:00+03:00') })
    for (const date of ['2026-10-17', '2026-02-30', 'invalid']) {
      expect(() => resubmit(readyToResubmit(), SARA, GVP, undefined, date)).toThrow(/deadline/)
    }
    for (const [date, days] of [['2026-10-18', 0], ['2026-11-18', 31]] as const) {
      const updated = resubmit(readyToResubmit(), SARA, GVP, undefined, date)
      expect(updated.reviewers[0]).toMatchObject({ dueDate: date, assignedDueDays: days })
    }
    expect(() => resubmit(readyToResubmit(), SARA, GVP, 'x'.repeat(501))).toThrow(/500/)
    vi.useRealTimers()
  })

  it.each([1, 499, 500])('preserves all %i characters of legacy resubmission comments', (length) => {
    const note = 'x'.repeat(length)
    const source = readyToResubmit(), before = structuredClone(source)
    const submitted = resubmit(source, SARA, GVP, note)
    expect(submitted.timeline.at(-1)?.note).toBe(note)
    expect(source).toEqual(before)
  })

  it('needs a completed compliance check of the new version', () => {
    const returned = returnAsReviewer(inReview(), NOURA, 'Fix section 4.')
    const updated = uploadVersion(returned, SARA, { fileName: 'SOP-001 v2.pdf', fileType: 'pdf' })
    expect(() => resubmit(updated, SARA, GVP)).toThrow(/compliance check/)
  })

  it('is not allowed after deleting back to a version from before the return', () => {
    const before = readyToResubmit()
    expect(canResubmit(before)).toBe(true)
    const back = deleteVersion(before, SARA, '2')
    expect(back.version).toBe('1')
    expect(canResubmit(back)).toBe(false)
    expect(() => resubmit(back, SARA, GVP)).toThrow(/new version/)
  })

  it('only the main author resubmits', () => {
    expect(() => resubmit(readyToResubmit(), REEM, GVP)).toThrow()
  })
})

describe('separation of duties', () => {
  it('never lets the author or a co-author review or approve', () => {
    expect(() => submitForReview(draft(), SARA, GVP, [SARA], [HUDA], undefined, undefined)).toThrow()
    expect(() => submitForReview(draft(), SARA, GVP, [NOURA], [REEM], undefined, undefined)).toThrow()
  })

  it('never lets the same person both review and approve', () => {
    expect(() => submitForReview(draft(), SARA, GVP, [NOURA], [NOURA, HUDA], undefined, undefined)).toThrow()
  })

  it('never adds a reviewer or approver as a co-author', () => {
    expect(() => addCoAuthor(inReview(), SARA, NOURA)).toThrow()
    expect(() => addCoAuthor(inReview(), SARA, HUDA)).toThrow()
  })
})

describe('optional due dates', () => {
  it('has no due date, and is never overdue, when no due days were set', () => {
    const submitted = submitForReview(draft(), SARA, GVP, [NOURA], [HUDA], undefined, undefined)
    expect(submitted.reviewDueAt).toBeUndefined()
    expect(isOverdue(submitted, 'review', Date.now() + 365 * DAY_MS)).toBe(false)
    const approval = completeReview(submitted, NOURA)
    expect(approval.approvalDueAt).toBeUndefined()
    expect(isOverdue(approval, 'approval', Date.now() + 365 * DAY_MS)).toBe(false)
  })

  it('is overdue after the due date, only while that stage is open', () => {
    const submitted = submitForReview(draft(), SARA, GVP, [NOURA], [HUDA], 2, undefined)
    expect(isOverdue(submitted, 'review', Date.now() + 1 * DAY_MS)).toBe(false)
    expect(isOverdue(submitted, 'review', Date.now() + 3 * DAY_MS)).toBe(true)
    expect(isOverdue(completeReview(submitted, NOURA), 'review', Date.now() + 3 * DAY_MS)).toBe(false)
  })

  it('accepts only whole numbers of days from 1 to 30', () => {
    for (const days of [0, 31, 1.5]) {
      expect(() => submitForReview(draft(), SARA, GVP, [NOURA], [HUDA], days, undefined)).toThrow(/1 to 30/)
    }
    expect(() => submitForReview(draft(), SARA, GVP, [NOURA], [HUDA], 1, 30)).not.toThrow()
  })
})

describe('version numbering', () => {
  const file = { fileName: 'SOP-001.pdf', fileType: 'pdf' as const }

  it('uses the next whole number', () => {
    expect(nextVersion(draft())).toBe('2')
    const v2 = uploadVersion(draft(), SARA, file)
    expect(nextVersion(v2)).toBe('3')
  })

  it('makes every upload a new current version, by the author or a co-author', () => {
    const v2 = uploadVersion(draft(), SARA, { fileName: 'b.docx', fileType: 'docx' })
    const v3 = uploadVersion(v2, REEM, { fileName: 'c.pdf', fileType: 'pdf' })
    expect(v3.versions.map((item) => [item.version, item.uploadedById])).toEqual([
      ['1', undefined],
      ['2', SARA],
      ['3', REEM],
    ])
    expect([v3.version, v3.fileName, v3.fileType]).toEqual(['3', 'c.pdf', 'pdf'])
    expect(v3.timeline.map((item) => [item.type, item.version])).toEqual([
      ['version-uploaded', '2'],
      ['version-uploaded', '3'],
    ])
  })

  it('never reuses the number of a deleted version', () => {
    const v2 = uploadVersion(draft(), SARA, file)
    const deleted = deleteVersion(v2, SARA, '2')
    expect(nextVersion(deleted)).toBe('3')
    expect(uploadVersion(deleted, SARA, file).version).toBe('3')
  })

  it('uploads only while Draft or Returned, by an author', () => {
    expect(() => uploadVersion(inReview(), SARA, file)).toThrow()
    expect(() => uploadVersion(inApproval(), SARA, file)).toThrow()
    expect(() => uploadVersion(draft(), NOURA, file)).toThrow()
    expect(() => uploadVersion(returnAsReviewer(inReview(), NOURA, 'Fix.'), REEM, file)).not.toThrow()
  })
})

describe('deleting a version', () => {
  const file = { fileName: 'SOP-001 v2.docx', fileType: 'docx' as const }
  /** Draft with v1 (pdf) and v2 (docx); v2 current. */
  const twoVersions = () =>
    uploadVersion(
      draft({ fileUrl: 'blob:v1', versions: [{ ...draft().versions[0], fileUrl: 'blob:v1' }] }),
      SARA,
      file,
    )

  /** Draft with v1 (main author Sara's) and v2 uploaded by co-author Reem; v2 current. */
  const withReemVersion = () => uploadVersion(draft(), REEM, file)

  /** The same SOP (v2 by Reem, checked) in each status. */
  function inEachStatus() {
    const submitted = submitForReview(
      { ...withReemVersion(), complianceChecks: [completedCheck('2')] },
      SARA,
      GVP,
      [NOURA],
      [HUDA],
      undefined,
      undefined,
    )
    const inApprovalStage = completeReview(submitted, NOURA)
    const approved = approveAs(inApprovalStage, HUDA)
    return {
      draft: withReemVersion(),
      returnedByReviewer: returnAsReviewer(submitted, NOURA, 'Fix.'),
      returnedByApprover: returnAsApprover(inApprovalStage, HUDA, 'Fix.'),
      inReview: submitted,
      inApproval: inApprovalStage,
      approved,
      published: publishAs(approved, HUDA),
    }
  }

  it('lets the main author delete any eligible unsubmitted version', () => {
    const sop = withReemVersion()
    expect(deleteVersionBlocker(sop, SARA, '1')).toBeUndefined()
    expect(deleteVersionBlocker(sop, SARA, '2')).toBeUndefined() // uploaded by co-author Reem
    expect(deleteVersion(sop, SARA, '2').versions.find((item) => item.version === '2')?.deletedAt).toBeDefined()
    expect(deleteVersion(sop, SARA, '1').versions.find((item) => item.version === '1')?.deletedAt).toBeDefined()
  })

  it('lets a co-author delete only the versions they uploaded', () => {
    const sop = withReemVersion()
    expect(deleteVersionBlocker(sop, REEM, '2')).toBeUndefined()
    expect(deleteVersion(sop, REEM, '2').versions.find((item) => item.version === '2')).toMatchObject({ deletedById: REEM })
    expect(deleteVersionBlocker(sop, REEM, '1')).toBe('not-uploader')
    expect(() => deleteVersion(sop, REEM, '1')).toThrow(/person who added this version/)
    // Someone who isn't an author can't delete anything.
    expect(deleteVersionBlocker(sop, NOURA, '2')).toBe('not-uploader')
    expect(() => deleteVersion(sop, NOURA, '2')).toThrow()
  })

  it('is allowed only while Draft or Returned, for the main author and a co-author alike', () => {
    const sops = inEachStatus()
    // Returned is its own status (shown on the step it came from), never treated as In Review or In Approval.
    for (const sop of [sops.draft]) {
      expect(deleteVersionBlocker(sop, SARA, '1')).toBeUndefined()
      expect(deleteVersionBlocker(sop, REEM, '2')).toBeUndefined()
      expect(() => deleteVersion(sop, REEM, '2')).not.toThrow()
    }
    for (const sop of [sops.returnedByReviewer, sops.returnedByApprover]) {
      // v1 was never submitted; v2 was submitted and remains protected after either kind of return.
      expect(deleteVersionBlocker(sop, SARA, '1')).toBeUndefined()
      for (const actor of [SARA, REEM]) {
        expect(deleteVersionBlocker(sop, actor, '2')).toBe('submitted-version')
        expect(() => deleteVersion(sop, actor, '2')).toThrow(/previously submitted/)
      }
      const newer = uploadVersion(sop, REEM, file)
      expect(deleteVersionBlocker(newer, SARA, '3')).toBeUndefined()
      expect(deleteVersionBlocker(newer, REEM, '3')).toBeUndefined()
      expect(() => deleteVersion(newer, REEM, '3')).not.toThrow()
    }
    for (const sop of [sops.inReview, sops.inApproval, sops.approved, sops.published]) {
      expect(deleteVersionBlocker(sop, SARA, '1')).toBe('status')
      expect(deleteVersionBlocker(sop, REEM, '2')).toBe('status')
      expect(() => deleteVersion(sop, SARA, '1')).toThrow(sop.status)
      expect(() => deleteVersion(sop, REEM, '2')).toThrow(sop.status)
    }
  })

  it('protects an originally submitted version after a return and a newer upload', () => {
    const returned = returnAsReviewer(inReview(), NOURA, 'Fix.')
    const newer = uploadVersion(returned, SARA, file)
    const before = structuredClone(newer)
    expect(deleteVersionBlocker(newer, SARA, '1')).toBe('submitted-version')
    expect(() => deleteVersion(newer, SARA, '1')).toThrow(/previously submitted/)
    expect(() => deleteVersion(newer, REEM, '1')).toThrow()
    expect(newer).toEqual(before)
    // The main author's newer unsubmitted version is eligible only for the main author.
    expect(deleteVersionBlocker(newer, REEM, '2')).toBe('not-uploader')
    const deleted = deleteVersion(newer, SARA, '2')
    expect(activeVersions(deleted).map((version) => version.version)).toEqual(['1'])
    // Now the last version: it deletes the SOP (delete_sop), which a past submission doesn't block.
    expect(deleteVersionBlocker(deleted, SARA, '1')).toBeUndefined()
    expect(deleteVersionBlocker(deleted, REEM, '1')).toBe('not-uploader')
    expect(deleted.timeline.slice(0, -1)).toEqual(newer.timeline)
    expect(deleted.timeline.at(-1)).toMatchObject({ type: 'version-deleted', version: '2', actorId: SARA })
    expect(nextVersion(deleted)).toBe('3')
  })

  it('protects every submitted and resubmitted version, including a co-author upload', () => {
    const returned = returnAsReviewer(inReview(), NOURA, 'Fix.')
    const v2 = uploadVersion(returned, REEM, file)
    const checked = { ...v2, complianceChecks: [...v2.complianceChecks, completedCheck('2')] }
    const again = resubmit(checked, SARA, GVP)
    const back = returnAsReviewer(again, NOURA, 'Another revision.')
    const v3 = uploadVersion(back, REEM, file)
    expect(v3.timeline.some((item) => item.type === 'resubmitted' && item.version === '2')).toBe(true)
    for (const version of ['1', '2']) {
      expect(deleteVersionBlocker(v3, SARA, version)).toBe('submitted-version')
      expect(() => deleteVersion(v3, SARA, version)).toThrow(/previously submitted/)
      expect(() => deleteVersion(v3, REEM, version)).toThrow()
    }
    expect(deleteVersionBlocker(v3, REEM, '2')).toBe('submitted-version')
    // Both the uploader and the main author may delete a newer, unsubmitted co-author version.
    for (const actor of [SARA, REEM]) {
      const deleted = deleteVersion(v3, actor, '3')
      expect(deleted.version).toBe('2')
      expect(activeVersions(deleted).map((version) => version.version)).toEqual(['1', '2'])
      expect(deleted.timeline.slice(0, -1)).toEqual(v3.timeline)
      expect(nextVersion(deleted)).toBe('4')
    }
  })

  it('the last version deletes the SOP: delete_sop’s statuses, the main author or the co-author who added it (20261209120000)', () => {
    // Never deleted on its own.
    expect(() => deleteVersion(draft(), SARA, '1')).toThrow(/one version/)
    expect(isLastVersion(draft(), '1')).toBe(true)
    expect(isLastVersion(twoVersions(), '1')).toBe(false)
    // The main author.
    expect(deleteVersionBlocker(draft(), SARA, '1')).toBeUndefined()
    expect(canDeleteLastVersion(draft(), SARA)).toBe(true)
    // A co-author only if they added it.
    expect(deleteVersionBlocker(draft(), REEM, '1')).toBe('not-uploader')
    expect(canDeleteLastVersion(draft(), REEM)).toBe(false)
    const reemOnly = deleteVersion(withReemVersion(), SARA, '1')
    expect(deleteVersionBlocker(reemOnly, REEM, '2')).toBeUndefined()
    expect(canDeleteLastVersion(reemOnly, REEM)).toBe(true)
    expect(canDeleteLastVersion(reemOnly, NOURA)).toBe(false)
    // In Review and In Approval too (as from My SOPs), even though the version was submitted; never approved or published.
    expect(deleteVersionBlocker(inReview(), SARA, '1')).toBeUndefined()
    expect(deleteVersionBlocker(inApproval(), SARA, '1')).toBeUndefined()
    for (const status of ['approved', 'published'] as const) {
      expect(deleteVersionBlocker(draft({ status }), SARA, '1')).toBe('status')
      expect(canDeleteLastVersion(draft({ status }), SARA)).toBe(false)
    }
    // With two versions, neither is the last.
    expect(canDeleteLastVersion(twoVersions(), SARA)).toBe(false)
  })

  it('makes the previous version current when the latest is deleted', () => {
    const back = deleteVersion(twoVersions(), SARA, '2')
    expect([back.version, back.fileName, back.fileType, back.fileUrl]).toEqual(['1', 'SOP-001.pdf', 'pdf', 'blob:v1'])
    expect(back.versions.find((item) => item.version === '2')).toMatchObject({ deletedById: SARA })
    expect(back.versions.find((item) => item.version === '2')?.deletedAt).toBeDefined()
    expect(back.timeline.at(-1)).toMatchObject({ type: 'version-deleted', actorId: SARA, version: '2' })
  })

  it('keeps the current version when an older one is deleted', () => {
    const kept = deleteVersion(twoVersions(), SARA, '1')
    expect([kept.version, kept.fileName]).toEqual(['2', 'SOP-001 v2.docx'])
    expect(kept.timeline.at(-1)).toMatchObject({ type: 'version-deleted', version: '1' })
    expect(() => deleteVersion(kept, SARA, '1')).toThrow() // already deleted
  })

  it('lets a co-author delete the current version they uploaded (the previous one becomes current)', () => {
    const back = deleteVersion(withReemVersion(), REEM, '2')
    expect(back.version).toBe('1')
  })
})

describe('running a compliance check', () => {
  const file = { fileName: 'SOP-001 v2.pdf', fileType: 'pdf' as const }

  it('lets the main author run it whoever uploaded the current version', () => {
    expect(checkBlocker(draft(), SARA)).toBeUndefined()
    const reemCurrent = uploadVersion(draft(), REEM, file)
    expect(checkBlocker(reemCurrent, SARA)).toBeUndefined()
    expect(() => assertCanRunCheck(reemCurrent, SARA)).not.toThrow()
  })

  it('lets a co-author run it only when they uploaded the current version', () => {
    // v1 is the main author's.
    expect(checkBlocker(draft(), REEM)).toBe('not-uploader')
    expect(() => assertCanRunCheck(draft(), REEM)).toThrow(/uploader/)
    const reemCurrent = uploadVersion(draft(), REEM, file)
    expect(checkBlocker(reemCurrent, REEM)).toBeUndefined()
    // Sara uploads v3: no longer Reem's version.
    expect(checkBlocker(uploadVersion(reemCurrent, SARA, file), REEM)).toBe('not-uploader')
    // Reem's v2 deleted: Sara's v1 is current again.
    expect(checkBlocker(deleteVersion(reemCurrent, SARA, '2'), REEM)).toBe('not-uploader')
  })

  it('never lets someone who isn’t an author run it', () => {
    expect(checkBlocker(draft(), NOURA)).toBe('not-uploader')
  })

  /** The same SOP (current v2 uploaded by co-author Reem, checked) in each status. */
  function inEachStatus() {
    const reemCurrent = { ...uploadVersion(draft(), REEM, file), complianceChecks: [completedCheck('2')] }
    const submitted = submitForReview(reemCurrent, SARA, GVP, [NOURA], [HUDA], undefined, undefined)
    const inApprovalStage = completeReview(submitted, NOURA)
    const approved = approveAs(inApprovalStage, HUDA)
    return {
      allowed: [
        reemCurrent,
        returnAsReviewer(submitted, NOURA, 'Fix.'),
        returnAsApprover(inApprovalStage, HUDA, 'Fix.'),
      ],
      blocked: [submitted, inApprovalStage, approved, publishAs(approved, HUDA)],
    }
  }

  it('is allowed while Draft or Returned (by a reviewer or an approver)', () => {
    for (const sop of inEachStatus().allowed) {
      expect(checkBlocker(sop, SARA)).toBeUndefined()
      expect(checkBlocker(sop, REEM)).toBeUndefined()
      expect(() => assertCanRunCheck(sop, REEM)).not.toThrow()
    }
  })

  it('is blocked In Review, In Approval, Approved and Published, for everyone', () => {
    const blocked = inEachStatus().blocked
    expect(blocked.map((sop) => sop.status)).toEqual(['in-review', 'in-approval', 'approved', 'published'])
    for (const sop of blocked) {
      expect(checkBlocker(sop, SARA)).toBe('status')
      expect(checkBlocker(sop, REEM)).toBe('status')
      expect(() => assertCanRunCheck(sop, SARA)).toThrow(sop.status)
    }
  })

  it('reports the status before the co-author rule', () => {
    // v1 is the main author's, so Reem is also not the uploader of the current version.
    const submitted = submitForReview(draft(), SARA, GVP, [NOURA], [HUDA], undefined, undefined)
    expect(checkBlocker(submitted, REEM)).toBe('status')
    expect(checkBlocker(returnAsReviewer(submitted, NOURA, 'Fix.'), REEM)).toBe('not-uploader')
  })
})

describe('uploading a version (unchanged)', () => {
  it('lets the main author and a co-author upload while Draft or Returned', () => {
    const file = { fileName: 'SOP-001 v2.pdf', fileType: 'pdf' as const }
    for (const sop of [draft(), returnAsReviewer(inReview(), NOURA, 'Fix.')]) {
      expect(uploadVersion(sop, SARA, file).version).toBe('2')
      expect(uploadVersion(sop, REEM, file).version).toBe('2')
    }
  })

  it("doesn't start a compliance check: Submit waits until someone runs one", () => {
    const uploaded = uploadVersion(draft(), SARA, { fileName: 'SOP-001 v2.pdf', fileType: 'pdf' })
    expect(uploaded.complianceChecks.filter((check) => check.version === '2')).toEqual([])
    expect(currentCheck(uploaded)).toBeUndefined()
    expect(hasCurrentCheck(uploaded, GVP)).toBe(false)
    expect(() => submitForReview(uploaded, SARA, GVP, [NOURA], [HUDA], undefined, undefined)).toThrow(/compliance check/)
  })
})

describe('review due date (Submit for review)', () => {
  it('is due at the end of the chosen day, local time (shown as 11:59 PM)', () => {
    const due = new Date(dueAtOfDate('2026-10-29'))
    expect([due.getFullYear(), due.getMonth(), due.getDate(), due.getHours(), due.getMinutes()]).toEqual([2026, 9, 29, 23, 59])
  })

  // Oct 18, 2026, 3:20 PM in Riyadh (review dates use Riyadh, whatever the device's time zone).
  const now = new Date('2026-10-18T15:20:00+03:00')

  it('allows today and any future date without a 30-day maximum', () => {
    expect(dueDateRange(now)).toEqual({ min: '2026-10-18' })
    expect(parseDueDate('2026-10-18', now)).toEqual({ valid: true, days: 0 })
    expect(parseDueDate('2026-10-19', now)).toEqual({ valid: true, days: 1 })
    expect(parseDueDate('2026-10-23', now)).toEqual({ valid: true, days: 5 })
    expect(parseDueDate('2026-11-18', now)).toEqual({ valid: true, days: 31 })
    const nextYear = '2027-10-18'
    expect(parseDueDate(nextYear, now)).toEqual({ valid: true, days: 365 })
  })

  it('rejects past dates, malformed values and nonexistent calendar days', () => {
    for (const date of ['2026-10-17', '2026-10-01', '2026-02-30', 'not a date', '2026-13-01']) {
      expect(parseDueDate(date, now).valid).toBe(false)
    }
  })

  it('is optional: empty means no due date', () => {
    expect(parseDueDate('', now)).toEqual({ valid: true })
  })

  it('counts calendar days, whatever the time of day or a daylight-saving change', () => {
    expect(daysFromToday('2026-10-19', new Date(2026, 9, 18, 23, 59))).toBe(1)
    expect(daysFromToday('2026-10-19', new Date(2026, 9, 18, 0, 1))).toBe(1)
    // Late March and late October cross daylight-saving changes in many time zones.
    expect(daysFromToday('2026-04-05', new Date(2026, 2, 20, 12))).toBe(16)
    expect(daysFromToday('2026-11-05', new Date(2026, 9, 20, 12))).toBe(16)
  })

  it('is due at the time of day it was submitted (5 days later), with no approval due date', () => {
    const submitted = submitForReview(draft(), SARA, GVP, [NOURA], [HUDA], 5, undefined)
    const submittedAt = submitted.timeline.find((item) => item.type === 'submitted')!.createdAt
    expect(new Date(submitted.reviewDueAt!).getTime() - new Date(submittedAt).getTime()).toBe(5 * DAY_MS)
    expect(submitted.approvalDueAt).toBeUndefined()
  })
})

describe('managing co-authors (Add co-authors, Remove)', () => {
  const OMAR = 'omar'
  const MAHA = 'maha'

  it('lets the main author add several co-authors in one update', () => {
    const added = addCoAuthors(draft(), SARA, [OMAR, MAHA])
    expect(added.coAuthorIds).toEqual([REEM, OMAR, MAHA])
    expect(added.timeline.map((item) => [item.type, item.actorId, item.subjectId])).toEqual([
      ['co-author-added', SARA, OMAR],
      ['co-author-added', SARA, MAHA],
    ])
  })

  it('adds nobody if one of them can’t be added', () => {
    // Noura reviews this SOP; Reem is already a co-author.
    expect(() => addCoAuthors(inReview(), SARA, [OMAR, NOURA])).toThrow()
    expect(() => addCoAuthors(draft(), SARA, [OMAR, REEM])).toThrow()
  })

  it('is only for the main author (the person being added can’t add themselves)', () => {
    expect(() => addCoAuthors(draft(), REEM, [OMAR])).toThrow(/Only the author/)
    expect(() => addCoAuthors(draft(), OMAR, [OMAR])).toThrow(/Only the author/)
  })

  it('lets the main author remove a co-author, but not a co-author themselves', () => {
    const removed = removeCoAuthor(draft(), SARA, REEM)
    expect(removed.coAuthorIds).toEqual([])
    expect(removed.timeline.at(-1)).toMatchObject({ type: 'co-author-removed', actorId: SARA, subjectId: REEM })
    expect(() => removeCoAuthor(draft(), REEM, REEM)).toThrow(/Only the author/)
  })
})

describe('SOP details (title and description)', () => {
  const details = (title: string, description: string) => ({ title, description })

  it('lets the main author change both, trimmed, without a timeline event', () => {
    const before = draft({ title: 'Old title', description: 'Old text', lastUpdated: '2026-01-01' })
    const changed = updateDetails(before, SARA, details('  New title  ', '  New scope and purpose.  '))
    expect(changed.title).toBe('New title')
    expect(changed.description).toBe('New scope and purpose.')
    expect(changed.lastUpdated).not.toBe('2026-01-01')
    expect(changed.timeline).toEqual(before.timeline)
    expect(updateDetails(before, SARA, details('Old title', '   ')).description).toBe('')
  })

  it('changes only the title and description: status, reviewers, versions and files stay as they are', () => {
    for (const before of [inReview(), inApproval()]) {
      const changed = updateDetails(before, SARA, details('Renamed during review', 'New text'))
      const { title: _title, description: _description, lastUpdated: _lastUpdated, ...rest } = changed
      const { title: _t, description: _d, lastUpdated: _l, ...kept } = before
      expect(rest).toEqual(kept)
      expect(changed.status).toBe(before.status)
      expect(changed.versions).toEqual(before.versions)
      expect(changed.fileName).toBe(before.fileName)
    }
  })

  it('is editable at any status before publishing', () => {
    expect(updateDetails(inReview(), SARA, details('T', 'During review')).description).toBe('During review')
    expect(updateDetails(inApproval(), SARA, details('T', 'During approval')).description).toBe('During approval')
    expect(() => updateDetails(draft({ status: 'published' }), SARA, details('T', 'Too late'))).toThrow(/published/)
  })

  it('is only for the main author, with a required title of up to 100 characters and up to 1000 for the description', () => {
    expect(() => updateDetails(draft(), REEM, details('T', 'Co-author edit'))).toThrow(/Only the main author/)
    expect(() => updateDetails(draft(), NOURA, details('T', 'Reviewer edit'))).toThrow(/Only the main author/)
    expect(() => updateDetails(draft(), SARA, details('   ', 'x'))).toThrow(/title is required/)
    expect(updateDetails(draft(), SARA, details('a'.repeat(100), '')).title).toHaveLength(100)
    expect(() => updateDetails(draft(), SARA, details('a'.repeat(101), ''))).toThrow(/100 characters/)
    expect(updateDetails(draft(), SARA, details('T', 'a'.repeat(1000))).description).toHaveLength(1000)
    expect(() => updateDetails(draft(), SARA, details('T', 'a'.repeat(1001)))).toThrow(/1000 characters/)
  })
})

describe('timeline recipients (display)', () => {
  const returnEvent = (sop: Sop) => sop.timeline.findLast((item) => item.type === 'returned')!

  it('shows a return as sent to the main author only', () => {
    const byReviewer = returnAsReviewer(inReview(), NOURA, 'Fix section 4.')
    expect(returnEvent(byReviewer).recipientIds).toEqual([SARA, REEM]) // stored recipients (notifications) unchanged
    expect(timelineRecipients(byReviewer, returnEvent(byReviewer))).toEqual([SARA])
    const byApprover = returnAsApprover(inApproval(), HUDA, 'Wrong owner listed.')
    expect(timelineRecipients(byApprover, returnEvent(byApprover))).toEqual([SARA])
  })

  it('shows a declined review request and a request for changes as sent to the main author only, old events too', () => {
    const sop = returnAsReviewer(inReview(), NOURA, 'Fix section 4.')
    for (const type of ['review-declined', 'review-changes-requested'] as const) {
      const stored = { ...returnEvent(sop), type, recipientIds: [SARA, REEM] } // as saved: author and co-authors
      expect(timelineRecipients(sop, stored)).toEqual([SARA])
    }
  })

  it('leaves rows addressed to others unchanged', () => {
    const submitted = inReview()
    const submit = submitted.timeline.find((item) => item.type === 'submitted')!
    expect(timelineRecipients(submitted, submit)).toEqual([NOURA])
    const responded = addResponse(returnAsReviewer(submitted, NOURA, 'Fix.'), REEM, 'Done.')
    expect(timelineRecipients(responded, responded.timeline.at(-1)!)).toEqual([NOURA])
  })

  it('doesn’t list a co-author who was removed after the return', () => {
    const returned = returnAsReviewer(inReview(), NOURA, 'Fix section 4.')
    const removed = removeCoAuthor(returned, SARA, REEM)
    expect(timelineRecipients(removed, returnEvent(removed))).toEqual([SARA])
  })
})

describe('responding to comments', () => {
  it('goes to everyone who commented in the latest round', () => {
    const reviewed = completeReview(inReview(), NOURA, 'Minor wording.')
    const returned = returnAsReviewer(reviewed, FAISAL, 'Fix section 4.')
    expect(responseRecipients(returned)).toEqual([NOURA, FAISAL])
    const responded = addResponse(returned, REEM, '  Fixed in the next version.  ')
    expect(responded.timeline.at(-1)).toMatchObject({
      type: 'response',
      actorId: REEM,
      recipientIds: [NOURA, FAISAL],
      note: 'Fixed in the next version.',
    })
    expect(responded.status).toBe('returned')
  })

  it('leaves out comments from earlier rounds', () => {
    // Each step a second apart, so the rounds don't share a timestamp.
    vi.useFakeTimers({ now: new Date('2026-03-01T08:00:00Z') })
    const tick = () => vi.advanceTimersByTime(1000)
    // Round 1: Noura (the current reviewer) returns it.
    const returned = returnAsReviewer(inReview(), NOURA, 'Fix section 4.')
    tick()
    const updated = uploadVersion(returned, SARA, { fileName: 'v2.pdf', fileType: 'pdf' })
    tick()
    const again = resubmit({ ...updated, complianceChecks: [...updated.complianceChecks, completedCheck('2')] }, SARA, GVP)
    tick()
    // Round 2: Noura completes, then Faisal returns it. Noura's round-1 comment is left out.
    const secondReturn = returnAsReviewer(completeReview(again, NOURA), FAISAL, 'Still missing the owner.')
    vi.useRealTimers()
    expect(responseRecipients(secondReturn)).toEqual([FAISAL])
  })

  it('needs comments to respond to, a text of up to 1000 characters, and an author', () => {
    expect(responseRecipients(draft())).toEqual([])
    expect(() => addResponse(draft(), SARA, 'Hello')).toThrow(/no comments/)
    const returned = returnAsReviewer(inReview(), NOURA, 'Fix.')
    expect(() => addResponse(returned, SARA, '   ')).toThrow()
    expect(() => addResponse(returned, SARA, 'x'.repeat(1001))).toThrow()
    expect(() => addResponse(returned, SARA, 'x'.repeat(1000))).not.toThrow()
    expect(() => addResponse(returned, NOURA, 'Reply')).toThrow()
  })

  it('is allowed in any status except Published', () => {
    const reviewed = completeReview(inReview(), NOURA, 'Good.')
    expect(() => addResponse(reviewed, SARA, 'Thanks')).not.toThrow()
    const approved = approveAs(approveAs(completeReview(reviewed, FAISAL), HUDA), KHALID)
    expect(() => addResponse(approved, SARA, 'Thanks')).not.toThrow()
    expect(() => addResponse(publishAs(approved, HUDA), SARA, 'Thanks')).toThrow(/published/)
  })
})

describe('comments linked to timeline events', () => {
  it('finds the comment saved with a return or a decision', () => {
    const returned = returnAsReviewer(completeReview(inReview(), NOURA, 'Fine by me.'), FAISAL, 'Fix section 4.')
    const completed = returned.timeline.find((item) => item.type === 'review-completed')!
    const returnEvent = returned.timeline.find((item) => item.type === 'returned')!
    expect(commentForEvent(returned, completed)?.text).toBe('Fine by me.')
    expect(commentForEvent(returned, returnEvent)?.text).toBe('Fix section 4.')
    const submitted = returned.timeline.find((item) => item.type === 'submitted')!
    expect(commentForEvent(returned, submitted)).toBeUndefined()
  })
})

describe('invalid actions are refused', () => {
  it('only the main author submits (not a co-author)', () => {
    expect(() => submitForReview(draft(), REEM, GVP, [NOURA], [HUDA], undefined, undefined)).toThrow()
  })

  it('only pending, assigned people decide, at their own stage', () => {
    expect(() => completeReview(inReview(), HUDA)).toThrow() // not a reviewer
    expect(() => completeReview(completeReview(inReview(), NOURA), NOURA)).toThrow() // already decided
    expect(() => approveAs(inReview(), HUDA)).toThrow() // still in review
    expect(() => completeReview(draft(), NOURA)).toThrow() // not submitted
  })

  it('a return needs a comment', () => {
    expect(() => returnAsReviewer(inReview(), NOURA, '   ')).toThrow()
  })

  it('only an assigned approver publishes, and only an approved SOP', () => {
    const approved = approveAs(approveAs(inApproval(), HUDA), KHALID)
    expect(() => publishAs(approved, NOURA)).toThrow()
    expect(() => publishAs(inApproval(), HUDA)).toThrow()
  })

  it('a version can only be uploaded while Draft or Returned', () => {
    expect(() => uploadVersion(inReview(), SARA, { fileName: 'x.pdf', fileType: 'pdf' })).toThrow()
  })
})

describe('routing to another department (PBI 23)', () => {
  /** A reviewer (by default from Pharmacovigilance; the SOP is in IT). */
  function person(id: string, overrides: Partial<User> = {}): User {
    return {
      id,
      name: id,
      email: `${id}@hawkim.demo`,
      initials: 'XX',
      departmentId: 'pharmacovigilance',
      permissions: ['reviewer'],
      ...overrides,
    }
  }
  const lama = person('lama')

  it('adds a pending reviewer from another department; the SOP waits for them too', () => {
    const submitted = inReview()
    // Noura is the current reviewer; Lama joins at the end of the order.
    const routed = routeToReviewer(submitted, NOURA, lama, '  Please check the PV parts.  ')
    expect(decisions(routed.reviewers)).toEqual({ [NOURA]: 'pending', [FAISAL]: 'pending', lama: 'pending' })
    expect(routed.reviewDueAt).toBe(submitted.reviewDueAt)
    expect(routed.timeline.at(-1)).toMatchObject({
      type: 'routed',
      actorId: NOURA,
      recipientIds: ['lama'],
      departmentId: 'pharmacovigilance',
      note: 'Please check the PV parts.',
    })
    const bothDone = completeReview(completeReview(routed, NOURA), FAISAL)
    expect(bothDone.status).toBe('in-review')
    expect(completeReview(bothDone, 'lama').status).toBe('in-approval')
  })

  it('resets the routed reviewer on resubmit, like everyone else', () => {
    // Noura routes Lama and completes; Faisal then returns it (Lama is still pending).
    const routed = completeReview(routeToReviewer(inReview(), NOURA, lama), NOURA)
    const returned = returnAsReviewer(routed, FAISAL, 'Fix it.')
    const updated = uploadVersion(returned, SARA, { fileName: 'v2.pdf', fileType: 'pdf' })
    const again = resubmit({ ...updated, complianceChecks: [...updated.complianceChecks, completedCheck('2')] }, SARA, GVP)
    expect(decisions(again.reviewers)).toEqual({ [NOURA]: 'pending', [FAISAL]: 'pending', lama: 'pending' })
  })

  it('resets a routed reviewer who returned the SOP after reaching the front of the queue', () => {
    const routed = routeToReviewer(inReview(), NOURA, lama)
    const returned = returnAsReviewer(completeReview(completeReview(routed, NOURA), FAISAL), 'lama', 'Fix it.')
    const updated = uploadVersion(returned, SARA, { fileName: 'v2.pdf', fileType: 'pdf' })
    const again = resubmit({ ...updated, complianceChecks: [...updated.complianceChecks, completedCheck('2')] }, SARA, GVP)
    expect(decisions(again.reviewers)).toEqual({ [NOURA]: 'pending', [FAISAL]: 'pending', lama: 'pending' })
  })

  it('rejects queued and completed reviewers, and appends without handing off', () => {
    expect(() => routeToReviewer(inReview(), FAISAL, lama)).toThrow(/current reviewer/)
    const nouraDone = completeReview(inReview(), NOURA)
    expect(() => routeToReviewer(nouraDone, NOURA, lama)).toThrow(/current reviewer/)
    const routed = routeToReviewer(nouraDone, FAISAL, lama)
    expect(decisions(routed.reviewers)).toEqual({ [NOURA]: 'completed', [FAISAL]: 'pending', lama: 'pending' })
    expect(routed.status).toBe('in-review')
    expect(currentReviewer(routed)?.userId).toBe(FAISAL)
    expect(routed.reviewers.map((person) => person.userId)).toEqual([NOURA, FAISAL, 'lama'])
  })

  it('is only for the current reviewer, while the SOP is In Review', () => {
    expect(() => routeToReviewer(inReview(), HUDA, lama)).toThrow(/current reviewer/)
    expect(() => routeToReviewer(inReview(), SARA, lama)).toThrow(/current reviewer/)
    expect(() => routeToReviewer(inApproval(), NOURA, lama)).toThrow()
    expect(() => routeToReviewer(draft(), NOURA, lama)).toThrow()
  })

  it('needs the Reviewer permission, another department and an active account', () => {
    expect(() => routeToReviewer(inReview(), NOURA, person('maha', { permissions: ['approver'] }))).toThrow()
    expect(() => routeToReviewer(inReview(), NOURA, person('reem2', { departmentId: 'information-technology' }))).toThrow()
    expect(() => routeToReviewer(inReview(), NOURA, person('gone', { deletedAt: '2026-01-01T00:00:00Z' }))).toThrow()
  })

  it('keeps separation of duties: never the author, a co-author, a reviewer or an approver', () => {
    for (const id of [SARA, REEM, NOURA, HUDA]) {
      expect(() => routeToReviewer(inReview(), NOURA, person(id)), id).toThrow()
    }
  })
})

describe('optional comments with a decision', () => {
  it('saves the comment with the reviewer or approver role, or nothing when empty', () => {
    const reviewed = completeReview(inReview(), NOURA, '  Looks good.  ')
    expect(reviewed.comments.map((comment) => [comment.authorUserId, comment.role, comment.text])).toEqual([
      [NOURA, 'reviewer', 'Looks good.'],
    ])
    expect(completeReview(inReview(), NOURA, '   ').comments).toEqual([])
    const approved = approveAs(inApproval(), HUDA, 'Approved for release.')
    expect(approved.comments.at(-1)).toMatchObject({ authorUserId: HUDA, role: 'approver', text: 'Approved for release.' })
  })
})


describe('individual reviewer deadlines and sequential handoffs', () => {
  function submitIndividual() {
    return submitForReview(draft(), SARA, GVP, [NOURA, FAISAL, 'lama'], [HUDA, KHALID], undefined, 3, undefined,
      { [NOURA]: '2026-10-20', [FAISAL]: '2026-10-25' })
  }
  function revise(sop: Sop): Sop {
    const updated = uploadVersion(sop, SARA, { fileName: 'revised.pdf', fileType: 'pdf' })
    return { ...updated, complianceChecks: [...updated.complianceChecks, completedCheck(updated.version)] }
  }
  it('stores independent original allocations and keeps remaining time separate', () => {
    vi.useFakeTimers({ now: new Date('2026-10-18T12:00:00.000+03:00') })
    const sop = submitIndividual()
    expect(sop.reviewers.map((person) => person.assignedDueDays)).toEqual([2, 7, null])
    vi.setSystemTime(new Date('2026-10-19T18:00:00.000+03:00'))
    expect(reviewerAssignedDays(sop, sop.reviewers[0])).toBe(2)
    const preciseDeadline = new Date('2026-10-20T23:59:59.999+03:00')
    expect(reviewerRemainingDays(sop, sop.reviewers[0])).toBeCloseTo(
      (preciseDeadline.getTime() - new Date('2026-10-19T18:00:00.000+03:00').getTime()) / DAY_MS,
      9,
    )
    expect(currentDueAt(sop)).toBe(preciseDeadline.toISOString())
  })
  it('guards every reviewer action and hands off to the next pending reviewer', () => {
    vi.useFakeTimers({ now: new Date('2026-10-18T12:00:00.000+03:00') })
    const sop = submitIndividual()
    expect(() => completeReview(sop, FAISAL)).toThrow(/current reviewer/)
    expect(() => returnAsReviewer(sop, FAISAL, 'Fix')).toThrow(/current reviewer/)
    expect(pendingPeople(sop)).toEqual([{ userId: NOURA, role: 'reviewer' }])
    const next = completeReview(sop, NOURA)
    expect(next.timeline.at(-1)).toMatchObject({ type: 'review-completed', recipientIds: [FAISAL] })
    expect(currentReviewer(next)?.userId).toBe(FAISAL)
    expect(currentDueAt(next)).toBe(reviewerDueAt(next, next.reviewers[1]))
    expect(isOverdue(sop, 'review', new Date('2026-10-21T00:00:00.000+03:00').getTime())).toBe(true)
    expect(isOverdue(next, 'review', new Date('2026-10-21T00:00:00.000+03:00').getTime())).toBe(false)
    const last = completeReview(next, FAISAL)
    expect(currentDueAt(last)).toBeUndefined()
    expect(isOverdue(last, 'review', new Date('2027-01-01T00:00:00.000+03:00').getTime())).toBe(false)
    const approval = completeReview(last, 'lama')
    expect(pendingPeople(approval)).toEqual([{ userId: HUDA, role: 'approver' }, { userId: KHALID, role: 'approver' }])
    expect(pendingPeople(approveAs(approval, KHALID))).toEqual([{ userId: HUDA, role: 'approver' }])
  })
  it('clears every deadline on resubmit and never brings original durations back', () => {
    vi.useFakeTimers({ now: new Date('2026-10-18T12:00:00.000+03:00') })
    const shifted = shiftDueDates(submitIndividual(), 3)
    expect(shifted.reviewers.map((person) => person.dueDate)).toEqual(['2026-10-17', '2026-10-22', undefined])
    expect(shifted.reviewers.map((person) => person.assignedDueDays)).toEqual([2, 7, null])
    const returned = returnAsReviewer(shifted, NOURA, 'Fix')
    vi.setSystemTime(new Date('2026-10-27T12:00:00.000+03:00'))
    const again = resubmit(revise(returned), SARA, GVP)
    expect(again.reviewers.map((person) => person.dueDate)).toEqual([undefined, undefined, undefined])
    expect(again.reviewers.map((person) => person.assignedDueDays)).toEqual([null, null, null])
    expect(again.reviewers.every((person) => person.decision === 'pending' && person.decidedAt === undefined)).toBe(true)
    expect(again.approvers.every((person) => person.decision === 'pending' && person.decidedAt === undefined)).toBe(true)
    expect(again.approvalDueAt).toBeUndefined()
    vi.setSystemTime(new Date('2026-11-05T12:00:00.000+03:00'))
    const twice = resubmit(revise(returnAsReviewer(again, NOURA, 'Again')), SARA, GVP, undefined, '2026-11-08')
    expect(twice.reviewers.map((person) => person.dueDate)).toEqual(['2026-11-08', undefined, undefined])
    expect(twice.reviewers.map((person) => person.assignedDueDays)).toEqual([3, null, null])
  })
  it('supports legacy records and explicit blanks without inheriting shared dates', () => {
    vi.useFakeTimers({ now: new Date('2026-10-18T12:00:00.000+03:00') })
    const legacy = inReview()
    legacy.reviewers = legacy.reviewers.map(({ userId, decision }) => ({ userId, decision }))
    expect(reviewerAssignedDays(legacy, legacy.reviewers[0])).toBe(5)
    expect(currentDueAt(legacy)).toBe(legacy.reviewDueAt)
    const again = resubmit(revise(returnAsReviewer(legacy, NOURA, 'Fix')), SARA, GVP)
    expect(currentDueAt(again)).toBe(again.reviewDueAt)
    const mixed = submitForReview(draft(), SARA, GVP, [NOURA, FAISAL], [HUDA], 5, undefined, undefined, { [FAISAL]: '2026-10-25' })
    expect(currentDueAt(mixed)).toBeUndefined()
    expect(reviewerAssignedDays(mixed, mixed.reviewers[0])).toBeUndefined()
    const datedLegacy = submitIndividual()
    datedLegacy.reviewers = datedLegacy.reviewers.map(({ assignedDueDays: _days, ...person }) => person)
    expect(reviewerAssignedDays(datedLegacy, datedLegacy.reviewers[0])).toBe(2)
    expect(shiftDueDates(datedLegacy, 3).reviewers[0].assignedDueDays).toBe(2)
  })
  it('validates dates at the workflow boundary and normalizes whitespace', () => {
    vi.useFakeTimers({ now: new Date('2026-10-18T12:00:00+03:00') })
    const invalidDates: Record<string, string>[] = [{ [NOURA]: '2026-02-30' }, { [NOURA]: '2026-10-17' }, { unknown: '2026-10-20' }, { [NOURA]: ' ' }]
    for (const dates of invalidDates) {
      expect(() => submitForReview(draft(), SARA, GVP, [NOURA], [HUDA], undefined, undefined, undefined, dates)).toThrow(/due date/)
    }
    const sop = submitForReview(draft(), SARA, GVP, [NOURA], [HUDA], undefined, undefined, undefined, { [NOURA]: ' 2026-10-20 ' })
    expect(sop.reviewers[0]).toMatchObject({ dueDate: '2026-10-20', assignedDueDays: 2 })
    const today = submitForReview(draft(), SARA, GVP, [NOURA], [HUDA], undefined, undefined, undefined, { [NOURA]: '2026-10-18' })
    expect(today.reviewers[0]).toMatchObject({ dueDate: '2026-10-18', assignedDueDays: 0 })
    const distant = submitForReview(draft(), SARA, GVP, [NOURA], [HUDA], undefined, undefined, undefined, { [NOURA]: '2026-11-18' })
    expect(distant.reviewers[0]).toMatchObject({ dueDate: '2026-11-18', assignedDueDays: 31 })
  })
})

describe('deleting a version after an internal review that never really started', () => {
  /** Sara's draft with versions 1 to 3 (3 current), and a round on version 1 when given. */
  function withRound(round?: Partial<InternalReviewRound>, request?: Partial<InternalReviewerAssignment>): Sop {
    const versions = ['1', '2', '3'].map((version) => ({ version, fileName: `v${version}.pdf`, fileType: 'pdf' as const, uploadedAt: '2026-01-01T08:00:00Z' }))
    const assignment = { id: 'q1', userId: NOURA, decision: 'pending', assignedAt: '2026-01-02T08:00:00Z', ...request } as InternalReviewerAssignment
    const internalReviewRounds: InternalReviewRound[] = round
      ? [{ id: 'r1', scope: 'internal', version: '1', status: 'closed', requestedById: SARA, requestedAt: '2026-01-02T08:00:00Z', assignedDueDays: null, assignments: [assignment], ...round }]
      : []
    // The round's submission stays in the timeline (the history is kept).
    const timeline = round ? [{ id: 'e1', type: 'submitted' as const, actorId: SARA, version: '1', createdAt: '2026-01-02T08:00:00Z' }] : []
    return draft({ version: '3', versions, internalReviewRounds, timeline })
  }

  it('lets the first version be deleted when it had no reviewers, keeping every other number', () => {
    const sop = withRound()
    expect(deleteVersionBlocker(sop, SARA, '1')).toBeUndefined()
    const deleted = deleteVersion(sop, SARA, '1')
    expect(activeVersions(deleted).map((version) => version.version)).toEqual(['2', '3'])
    expect(deleted.version).toBe('3')
    expect(deleted.versions.find((version) => version.version === '1')?.deletedAt).toBeDefined()
    // The next upload doesn't reuse a number.
    expect(nextVersion(deleted)).toBe('4')
    expect(uploadVersion(deleted, SARA, { fileName: 'v4.pdf', fileType: 'pdf' }).version).toBe('4')
  })

  it('lets a version be deleted when its only reviewer was removed before accepting', () => {
    const sop = withRound({}, { decision: 'removed', decisionBeforeRemoval: 'pending', removedAt: '2026-01-03T08:00:00Z' })
    expect(isReviewProtectedVersion(sop, '1')).toBe(false)
    expect(deleteVersionBlocker(sop, SARA, '1')).toBeUndefined()
    const deleted = deleteVersion(sop, SARA, '1')
    expect(activeVersions(deleted).map((version) => version.version)).toEqual(['2', '3'])
    // The round, its request and the submission stay.
    expect(deleted.internalReviewRounds).toEqual(sop.internalReviewRounds)
    expect(deleted.timeline.slice(0, -1)).toEqual(sop.timeline)
  })

  it('lets it be deleted when the only request was declined, expired or withdrawn', () => {
    for (const decision of ['declined', 'expired', 'withdrawn'] as InternalReviewDecision[]) {
      expect(deleteVersionBlocker(withRound({}, { decision }), SARA, '1'), decision).toBeUndefined()
    }
  })

  it('keeps protecting a version with an active reviewer', () => {
    for (const decision of ['pending', 'accepted'] as InternalReviewDecision[]) {
      const sop = withRound({ status: 'open' }, { decision, acceptedAt: decision === 'accepted' ? '2026-01-03T08:00:00Z' : undefined })
      expect(deleteVersionBlocker(sop, SARA, '1'), decision).toBe('submitted-version')
    }
  })

  it('keeps protecting a version with a completed or returned review', () => {
    expect(deleteVersionBlocker(withRound({ status: 'completed' }, { decision: 'completed', acceptedAt: '2026-01-03T08:00:00Z' }), SARA, '1')).toBe('submitted-version')
    expect(deleteVersionBlocker(withRound({ status: 'changes-requested' }, { decision: 'returned', acceptedAt: '2026-01-03T08:00:00Z' }), SARA, '1')).toBe('submitted-version')
  })

  it('keeps protecting a version whose reviewer was removed after accepting, or that has comments', () => {
    const removedAfterAccepting = withRound({}, { decision: 'removed', decisionBeforeRemoval: 'accepted', acceptedAt: '2026-01-03T08:00:00Z' })
    expect(deleteVersionBlocker(removedAfterAccepting, SARA, '1')).toBe('submitted-version')
    const commented = { ...withRound({}, { decision: 'removed', decisionBeforeRemoval: 'pending' }),
      comments: [{ id: 'c1', authorUserId: NOURA, role: 'reviewer' as const, text: 'A note', createdAt: '2026-01-03T08:00:00Z', version: '1' }] }
    expect(deleteVersionBlocker(commented, SARA, '1')).toBe('submitted-version')
  })
})
