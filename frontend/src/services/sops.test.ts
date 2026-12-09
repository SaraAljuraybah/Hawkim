import { beforeEach, describe, expect, it, vi } from 'vitest'
import { SYSTEM_ACTOR } from '../data/mock/types'
import { SopDeleteError } from '../lib/mySops'
import { SopTitleTakenError } from '../lib/sopTitle'
import { addCoAuthors, createSop, deleteSop, deleteSopVersion, fetchSop, fetchSops, removeCoAuthor, toSop, toSopEvidence, updateSopDetails, uploadSopVersion, type SopRow } from './sops'

const rpc = vi.fn()
const invoke = vi.fn()
const query = { select: vi.fn(), eq: vi.fn(), order: vi.fn(), maybeSingle: vi.fn() }
const from = vi.fn(() => query)
vi.mock('./supabase', () => ({ supabase: () => ({ rpc, from, functions: { invoke } }) }))
/** What supabase-js returns for a non-2xx answer from an Edge Function. */
const refused = (status: number, body: unknown) => ({ message: 'Edge Function returned a non-2xx status code', context: new Response(JSON.stringify(body), { status }) })

beforeEach(() => {
  vi.clearAllMocks()
  query.select.mockReturnValue(query)
  query.eq.mockReturnValue(query)
  query.order.mockResolvedValue({ data: [], error: null })
  query.maybeSingle.mockResolvedValue({ data: null, error: null })
})

const row: SopRow = {
  id: 'uuid-sop', code: 'SOP-001', title: 'Backup Procedure', description: '', department_id: 'information-technology',
  author_id: 'uuid-sara', status: 'draft', current_version: 3, updated_at: '2026-10-26T09:00:00Z',
  sop_versions: [
    { version: 3, file_name: 'Backup v3.pdf', file_type: 'pdf', storage_path: 'uuid-sara/c.pdf', uploaded_by: 'uuid-sara', uploaded_at: '2026-10-26T09:00:00Z', deleted_at: null, deleted_by: null },
    { version: 1, file_name: 'Backup.docx', file_type: 'docx', storage_path: 'uuid-sara/a.docx', uploaded_by: 'uuid-sara', uploaded_at: '2026-10-24T09:00:00Z', deleted_at: null, deleted_by: null },
    { version: 2, file_name: 'Backup v2.docx', file_type: 'docx', storage_path: 'uuid-sara/b.docx', uploaded_by: 'uuid-sara', uploaded_at: '2026-10-25T09:00:00Z', deleted_at: '2026-10-25T10:00:00Z', deleted_by: 'uuid-sara' },
  ],
  sop_co_authors: [
    { user_id: 'uuid-omar', added_at: '2026-10-26T10:00:00Z' },
    { user_id: 'uuid-reem', added_at: '2026-10-25T10:00:00Z' },
  ],
  compliance_checks: [
    {
      id: 'chk-2', sop_version: 3, status: 'running', engine: 'sample', triggered_by: 'uuid-sara', started_at: '2026-10-26T09:05:00Z', completed_at: null,
      guideline_versions: { name: 'GVP', version: '4.0' }, compliance_findings: [],
    },
    {
      id: 'chk-1', sop_version: 1, status: 'completed', engine: 'sample', triggered_by: 'uuid-sara', started_at: '2026-10-24T09:05:00Z', completed_at: '2026-10-24T09:05:03Z',
      guideline_versions: { name: 'GVP', version: '4.0' },
      compliance_findings: [
        { id: 'f2', result: 'partial', justification: 'Second', sop_reference: null, recommended_action: 'Fix it', position: 2, guideline_requirements: { code: 'R2', module: 'Module I', section: 'I.B.10', section_title: 'Record management', short_title: 'Retention of records', page: 22, summary: 'Records are protected.' } },
        { id: 'f1', result: 'compliant', justification: 'First', sop_reference: 'Section 4.2', recommended_action: null, position: 1, guideline_requirements: { code: 'R1', module: 'Module I', section: 'I.B.10', section_title: 'Record management', short_title: 'Access to records', page: 22, summary: 'Access is limited.' } },
      ],
    },
  ],
  review_rounds: [
    {
      id: 'round-1', version: 1, status: 'open', requested_by: 'uuid-sara', requested_at: '2026-10-24T10:00:00Z', closed_at: null,
      review_requests: [
        { id: 'req-2', seq: 2, reviewer_id: 'uuid-lulwah', status: 'removed', assigned_at: '2026-10-24T10:00:00Z', response_due_date: null, review_duration_days: null,
          accepted_at: '2026-10-24T11:00:00Z', review_due_date: null, decided_at: '2026-10-24T12:00:00Z', decline_reason: null, comment_id: 'c-1', withdrawn_at: null, expired_at: null,
          removed_at: '2026-10-25T09:00:00Z', removed_by: 'uuid-sara', removal_reason: 'Not needed', status_before_removal: 'completed' },
        { id: 'req-1', seq: 1, reviewer_id: 'uuid-noura', status: 'accepted', assigned_at: '2026-10-24T10:00:00Z', response_due_date: '2026-10-26', review_duration_days: 5,
          accepted_at: '2026-10-24T11:00:00Z', review_due_date: '2026-10-29', decided_at: null, decline_reason: null, comment_id: null, withdrawn_at: null, expired_at: null,
          removed_at: null, removed_by: null, removal_reason: null, status_before_removal: null },
      ],
    },
  ],
  sop_comments: [
    { id: 'c-1', version: 1, author_id: 'uuid-lulwah', role: 'reviewer', text: 'Looks fine', review_round_id: 'round-1', review_request_id: 'req-2', created_at: '2026-10-24T12:00:00Z' },
  ],
  timeline_events: [
    { id: 'e2', type: 'version-uploaded', actor_id: 'uuid-sara', version: 2, recipient_ids: [], subject_id: null, note: null, created_at: '2026-10-25T09:00:00Z', review_round_id: null, review_request_id: null, comment_id: null },
    { id: 'e1', type: 'version-uploaded', actor_id: null, version: 1, recipient_ids: ['uuid-noura'], subject_id: null, note: 'Hello', created_at: '2026-10-24T09:00:00Z', review_round_id: null, review_request_id: null, comment_id: null },
  ],
}

describe('SOPs from the database', () => {
  it('takes the current file from the current version and keeps versions oldest first, deleted ones too', () => {
    const sop = toSop(row)
    expect(sop).toMatchObject({ id: 'uuid-sop', code: 'SOP-001', version: '3', fileName: 'Backup v3.pdf', fileType: 'pdf', authorId: 'uuid-sara', status: 'draft' })
    expect(sop.versions.map((version) => version.version)).toEqual(['1', '2', '3'])
    expect(sop.versions[1]).toMatchObject({ deletedAt: '2026-10-25T10:00:00Z', deletedById: 'uuid-sara', storagePath: 'uuid-sara/b.docx' })
    expect(sop.versions[0].fileUrl).toBeUndefined()
  })

  it('lists the co-authors in the order they were added', () => {
    expect(toSop(row).coAuthorIds).toEqual(['uuid-reem', 'uuid-omar'])
  })

  it('keeps the compliance checks oldest first, with their findings in order and requirements by code', () => {
    const [first, second] = toSop(row).complianceChecks
    expect(first).toEqual({
      id: 'chk-1', sopId: 'uuid-sop', version: '1', status: 'completed', engine: 'sample', startedAt: '2026-10-24T09:05:00Z', completedAt: '2026-10-24T09:05:03Z',
      triggeredById: 'uuid-sara', guideline: { name: 'GVP', version: '4.0' },
      findings: [
        { id: 'f1', requirementId: 'R1', result: 'compliant', justification: 'First', sopReference: 'Section 4.2', requirement: { id: 'R1', module: 'Module I', section: 'I.B.10', sectionTitle: 'Record management', shortTitle: 'Access to records', page: 22, summary: 'Access is limited.' } },
        { id: 'f2', requirementId: 'R2', result: 'partial', justification: 'Second', recommendedAction: 'Fix it', requirement: { id: 'R2', module: 'Module I', section: 'I.B.10', sectionTitle: 'Record management', shortTitle: 'Retention of records', page: 22, summary: 'Records are protected.' } },
      ],
    })
    expect(second).toMatchObject({ id: 'chk-2', version: '3', status: 'running', findings: [] })
    expect(second.completedAt).toBeUndefined()
  })

  it('keeps the SOP text of a finding\'s evidence, in the steps\' order, with section and page', () => {
    const stored = structuredClone(row)
    stored.compliance_checks[1].compliance_findings[1].evidence = {
      requirement_text: 'The requirement.',
      steps: [
        { section: '5-4-2', heading: '5 Procedures > 5-4-2', page: 4, result: 'compliant', sop_evidence: '  Update RMP Summary (Part VI). ' },
        { section: '(start of document)', heading: '', result: 'partial', sop_evidence: 'Second quote.' },
        { section: '6-1', page: 7, result: 'not-addressed', sop_evidence: '   ' },
      ],
    }
    expect(toSop(stored).complianceChecks[0].findings[0].sopEvidence).toEqual([
      { section: '5-4-2', page: 4, text: 'Update RMP Summary (Part VI).' },
      { section: '(start of document)', text: 'Second quote.' },
    ])
  })

  it('uses the step\'s whole text when the model quoted nothing, and the quote when both exist', () => {
    expect(toSopEvidence({ steps: [
      { section: '5-1-3', page: 4, result: 'not-addressed', sop_evidence: null, sop_text: ' The whole step. ' },
      { section: '5-2', page: 5, result: 'compliant', sop_evidence: 'The quote.', sop_text: 'The whole step 2.' },
      { section: '5-3', result: 'partial', sop_evidence: '  ', sop_text: 'The whole step 3.' },
      { section: '5-4', result: 'not-addressed', sop_evidence: '', sop_text: '  ' },
      { section: '5-5', result: 'not-addressed', sop_text: 42 },
    ] })).toEqual([
      { section: '5-1-3', page: 4, text: 'The whole step.' },
      { section: '5-2', page: 5, text: 'The quote.' },
      { section: '5-3', text: 'The whole step 3.' },
    ])
  })

  it('ignores missing or malformed evidence without errors', () => {
    expect(toSopEvidence(null)).toBeUndefined()
    expect(toSopEvidence(undefined)).toBeUndefined()
    expect(toSopEvidence('steps')).toBeUndefined()
    expect(toSopEvidence({ requirement_text: 'Only this.' })).toBeUndefined()
    expect(toSopEvidence({ steps: 'not a list' })).toBeUndefined()
    expect(toSopEvidence({ steps: [] })).toBeUndefined()
    expect(toSopEvidence({ steps: [null, 3, 'text', [], { sop_evidence: '' }, { sop_evidence: 42 }, { section: '1' }] })).toBeUndefined()
    // A malformed section or page is dropped, the quote kept.
    expect(toSopEvidence({ steps: [{ section: 5, page: '4', sop_evidence: 'Quote.' }, { section: '1', page: 0, sop_evidence: 'B.' }, { section: '2', page: 1.5, sop_evidence: 'C.' }] })).toEqual([
      { section: '', text: 'Quote.' }, { section: '1', text: 'B.' }, { section: '2', text: 'C.' },
    ])
    // Sample findings (no evidence) get no SOP text.
    expect(toSop(row).complianceChecks[0].findings.every((finding) => !('sopEvidence' in finding))).toBe(true)
  })

  it('keeps the review rounds with their requests in the order they were sent, only with the fields that are set', () => {
    const [round] = toSop(row).internalReviewRounds!
    expect(round).toMatchObject({ id: 'round-1', scope: 'internal', version: '1', status: 'open', requestedById: 'uuid-sara', assignedDueDays: null })
    expect(round.closedAt).toBeUndefined()
    expect(round.assignments.map((request) => request.id)).toEqual(['req-1', 'req-2'])
    expect(round.assignments[0]).toEqual({
      id: 'req-1', userId: 'uuid-noura', decision: 'accepted', assignedAt: '2026-10-24T10:00:00Z', assignedDueDays: null,
      responseDueDate: '2026-10-26', reviewDurationDays: 5, acceptedAt: '2026-10-24T11:00:00Z', reviewDueDate: '2026-10-29',
    })
    expect(round.assignments[1]).toMatchObject({ decision: 'removed', removedById: 'uuid-sara', removalReason: 'Not needed', decisionBeforeRemoval: 'completed', commentId: 'c-1' })
  })

  it('preserves the authoritative server deadlines and the per-request policy without recalculating history', () => {
    const stored = structuredClone(row)
    const request = stored.review_rounds[0].review_requests[1]
    request.response_due_at = '2026-10-26T20:59:59.999Z'
    request.review_due_at = '2026-10-29T20:59:59.999Z'
    request.deadline_policy = 'riyadh-working-days-v1'
    expect(toSop(stored).internalReviewRounds![0].assignments[0]).toMatchObject({
      responseDueDate: '2026-10-26', responseDueAt: '2026-10-26T20:59:59.999Z',
      reviewDueDate: '2026-10-29', reviewDueAt: '2026-10-29T20:59:59.999Z', deadlinePolicy: 'riyadh-working-days-v1',
    })
    request.deadline_policy = 'calendar-v1'
    expect(toSop(stored).internalReviewRounds![0].assignments[0]).toMatchObject({
      responseDueAt: request.response_due_at,
      reviewDueAt: request.review_due_at, deadlinePolicy: 'calendar-v1',
    })
  })

  it('leaves missing legacy allocation metadata unset instead of deriving new working-day values', () => {
    const stored = structuredClone(row)
    const request = stored.review_rounds[0].review_requests[1]
    request.deadline_policy = null
    const assignment = toSop(stored).internalReviewRounds![0].assignments[0]
    expect(assignment.deadlinePolicy).toBeUndefined()
    expect(assignment.responseDueDate).toBe('2026-10-26')
    expect(assignment.reviewDueDate).toBe('2026-10-29')
  })

  it('shows the latest round\'s reviewers in the shared views, and keeps the reviewer comments', () => {
    const sop = toSop(row)
    expect(sop.reviewers.map((person) => [person.userId, person.decision])).toEqual([['uuid-noura', 'pending'], ['uuid-lulwah', 'cancelled']])
    expect(sop.comments).toEqual([{ id: 'c-1', authorUserId: 'uuid-lulwah', role: 'reviewer', text: 'Looks fine', version: '1', createdAt: '2026-10-24T12:00:00Z', reviewRoundId: 'round-1', reviewAssignmentId: 'req-2' }])
  })

  it('starts without approvers, which are still kept in the browser', () => {
    expect(toSop(row)).toMatchObject({ approvers: [] })
    expect(toSop(row).description).toBeUndefined()
  })

  it('turns timeline events into the app\'s events, oldest first', () => {
    expect(toSop(row).timeline).toEqual([
      { id: 'e1', type: 'version-uploaded', actorId: SYSTEM_ACTOR, version: '1', createdAt: '2026-10-24T09:00:00Z', recipientIds: ['uuid-noura'], note: 'Hello' },
      { id: 'e2', type: 'version-uploaded', actorId: 'uuid-sara', version: '2', createdAt: '2026-10-25T09:00:00Z' },
    ])
  })
})

describe('a changed review deadline in the timeline', () => {
  it('keeps the old and new deadlines, and leaves out an old deadline that was empty', () => {
    const event = (previous: string | null) => ({ ...row.timeline_events[0], type: 'review-deadline-changed' as const, previous_review_due_at: previous, new_review_due_at: '2026-11-03T20:59:59.999Z' })
    const stored = { ...row, timeline_events: [event('2026-11-05T20:59:59.999Z')] }
    expect(toSop(stored).timeline[0]).toMatchObject({ previousReviewDueAt: '2026-11-05T20:59:59.999Z', newReviewDueAt: '2026-11-03T20:59:59.999Z' })
    expect(toSop({ ...row, timeline_events: [event(null)] }).timeline[0].previousReviewDueAt).toBeUndefined()
  })
})

describe('a changed review duration in the timeline', () => {
  it('keeps the old and new durations of a pending request, and leaves out an old one that was empty', () => {
    const event = (previous: number | null) => ({ ...row.timeline_events[0], type: 'review-duration-changed' as const, previous_review_duration_days: previous, new_review_duration_days: 7 })
    expect(toSop({ ...row, timeline_events: [event(3)] }).timeline[0]).toMatchObject({ type: 'review-duration-changed', previousReviewDurationDays: 3, newReviewDurationDays: 7 })
    expect(toSop({ ...row, timeline_events: [event(null)] }).timeline[0].previousReviewDurationDays).toBeUndefined()
  })
})

describe('reading SOPs', () => {
  it('selects the saved deadlines and their policy, but no column outside the schema', async () => {
    await fetchSops()
    await fetchSop('uuid-sop')
    expect(query.select).toHaveBeenCalledTimes(2)
    for (const [columns] of query.select.mock.calls) {
      expect(columns).toContain('response_due_at')
      expect(columns).toContain('review_due_at')
      expect(columns).toContain('deadline_policy')
      expect(columns).not.toContain('response_counts_from')
    }
  })

  it('reports a failed read instead of retrying with different columns', async () => {
    const error = { message: 'column review_requests.example does not exist', code: '42703' }
    query.order.mockResolvedValueOnce({ data: null, error })
    query.maybeSingle.mockResolvedValueOnce({ data: null, error })
    await expect(fetchSops()).rejects.toThrow(error.message)
    await expect(fetchSop('uuid-sop')).rejects.toThrow(error.message)
    expect(query.select).toHaveBeenCalledTimes(2)
  })

  it('never reads the check\'s metadata (the browser may not: the report reads it through compliance_check_procedures)', async () => {
    await fetchSops()
    const [columns] = query.select.mock.calls.at(-1)!
    expect(columns).not.toMatch(/\bmetadata\b/)
    expect(columns).not.toContain('steps_checked')
    expect(columns).toContain('compliance_checks!compliance_checks_sop_id_fkey (id, sop_version, status, engine, triggered_by, started_at, completed_at, error_message,\n')
    expect(toSop(row).complianceChecks[0]).not.toHaveProperty('stepsChecked')
  })


  it('keeps a failed check\'s reason (error_message), and none for other checks', () => {
    const failedRow = { ...row, compliance_checks: [{ ...row.compliance_checks[0], status: 'failed' as const, completed_at: '2026-10-26T09:08:00Z', error_message: 'The compliance checker lost its connection.' }] }
    expect(toSop(failedRow).complianceChecks[0].errorMessage).toBe('The compliance checker lost its connection.')
    const runningRow = { ...row, compliance_checks: [{ ...row.compliance_checks[0], error_message: 'left over' }] }
    expect(toSop(runningRow).complianceChecks[0]).not.toHaveProperty('errorMessage')
  })

  it('reads the findings\' evidence (for the SOP text) next to the SOP reference', async () => {
    await fetchSops()
    const [columns] = query.select.mock.calls.at(-1)!
    expect(columns).toContain('sop_reference, evidence,')
  })

  it('names the relationship of each embedded table, since sops and sop_versions are linked twice', async () => {
    await fetchSops()
    await fetchSop('uuid-sop')
    expect(from).toHaveBeenCalledWith('sops')
    for (const [columns] of query.select.mock.calls) {
      expect(columns).toContain('sop_versions!sop_versions_sop_id_fkey (')
      expect(columns).toContain('timeline_events!timeline_events_sop_id_fkey (')
      expect(columns).toContain('sop_co_authors!sop_co_authors_sop_id_fkey (')
      expect(columns).toContain('compliance_checks!compliance_checks_sop_id_fkey (')
      expect(columns).toContain('compliance_findings!compliance_findings_check_id_fkey (')
      expect(columns).toContain('review_rounds!review_rounds_sop_id_fkey (')
      expect(columns).toContain('review_requests!review_requests_round_id_fkey (')
      expect(columns).toContain('sop_comments!sop_comments_sop_id_fkey (')
      // No embed without a named relationship.
      expect(columns).not.toMatch(/\b(sop_versions|sop_co_authors|timeline_events|compliance_checks|compliance_findings|guideline_versions|guideline_requirements|review_rounds|review_requests|sop_comments) \(/)
    }
  })
})

describe('saving SOPs and versions', () => {
  const file = { storagePath: 'uuid-sara/a.pdf', fileName: 'Backup.pdf' }

  it('creates an SOP through the database function', async () => {
    rpc.mockResolvedValue({ data: 'uuid-new', error: null })
    expect(await createSop({ title: 'Backup', departmentId: 'information-technology', file })).toBe('uuid-new')
    expect(rpc).toHaveBeenCalledWith('create_sop', {
      p_title: 'Backup', p_description: '', p_department_id: 'information-technology', p_storage_path: 'uuid-sara/a.pdf', p_file_name: 'Backup.pdf',
    })
  })

  it('refuses blank or overlong titles before calling the database and trims accepted titles', async () => {
    for (const title of ['', '  ', 'x'.repeat(101)]) {
      await expect(createSop({ title, departmentId: 'information-technology', file })).rejects.toThrow(/1 to 100/)
    }
    expect(rpc).not.toHaveBeenCalled()
    rpc.mockResolvedValue({ data: 'uuid-new', error: null })
    await createSop({ title: '  Backup  ', departmentId: 'information-technology', file })
    expect(rpc).toHaveBeenLastCalledWith('create_sop', expect.objectContaining({ p_title: 'Backup' }))
  })

  it('uses the existing 100 UTF-16-unit title limit for supplementary Unicode characters', async () => {
    const title = '😀'.repeat(50)
    rpc.mockResolvedValue({ data: 'uuid-new', error: null })
    await createSop({ title, departmentId: 'information-technology', file })
    expect(rpc).toHaveBeenLastCalledWith('create_sop', expect.objectContaining({ p_title: title }))
    rpc.mockClear()
    await expect(createSop({ title: title + 'x', departmentId: 'information-technology', file })).rejects.toThrow(/1 to 100/)
    expect(rpc).not.toHaveBeenCalled()
  })

  it('uploads and deletes versions through the database functions', async () => {
    rpc.mockResolvedValue({ data: 4, error: null })
    expect(await uploadSopVersion('uuid-sop', file)).toBe('4')
    expect(rpc).toHaveBeenCalledWith('upload_sop_version', { p_sop_id: 'uuid-sop', p_storage_path: 'uuid-sara/a.pdf', p_file_name: 'Backup.pdf' })
    // A version (row and file) is deleted by the Edge Function, never the RPC directly.
    rpc.mockClear()
    invoke.mockResolvedValue({ data: { deleted: true }, error: null })
    await deleteSopVersion('uuid-sop', '2')
    expect(invoke).toHaveBeenCalledWith('delete-sop', { body: { action: 'delete-version', sopId: 'uuid-sop', version: 2 } })
    expect(rpc).not.toHaveBeenCalled()
  })

  it('deletes a whole SOP with its justification through the Edge Function', async () => {
    invoke.mockResolvedValue({ data: { deleted: true }, error: null })
    await deleteSop('uuid-sop', 'No longer needed')
    expect(invoke).toHaveBeenCalledWith('delete-sop', { body: { action: 'delete-sop', sopId: 'uuid-sop', reason: 'No longer needed' } })
    expect(rpc).not.toHaveBeenCalled()
  })

  it.each(['not-found', 'not-allowed', 'not-deletable', 'check-running', 'invalid-reason'] as const)('passes on the %s refusal with its code', async (code) => {
    invoke.mockResolvedValue({ data: null, error: refused(409, { error: code, message: 'From the database' }) })
    const error = await deleteSop('uuid-sop', 'Reason').catch((caught: unknown) => caught)
    expect(error).toBeInstanceOf(SopDeleteError)
    expect(error).toMatchObject({ code, message: 'From the database' })
  })

  it('reports anything unexpected as failed', async () => {
    invoke.mockResolvedValue({ data: null, error: refused(500, { error: 'failed' }) })
    await expect(deleteSop('uuid-sop', 'Reason')).rejects.toMatchObject({ code: 'failed' })
    invoke.mockResolvedValue({ data: null, error: { message: 'Failed to send a request to the Edge Function' } })
    await expect(deleteSop('uuid-sop', 'Reason')).rejects.toMatchObject({ code: 'failed', message: 'Failed to send a request to the Edge Function' })
  })

  it('adds and removes co-authors through the database functions', async () => {
    rpc.mockResolvedValue({ data: null, error: null })
    await addCoAuthors('uuid-sop', ['uuid-reem', 'uuid-omar'])
    expect(rpc).toHaveBeenCalledWith('add_co_authors', { p_sop_id: 'uuid-sop', p_user_ids: ['uuid-reem', 'uuid-omar'] })
    await removeCoAuthor('uuid-sop', 'uuid-reem')
    expect(rpc).toHaveBeenCalledWith('remove_co_author', { p_sop_id: 'uuid-sop', p_user_id: 'uuid-reem' })
    rpc.mockResolvedValue({ data: null, error: { message: "A co-author must be from the SOP's department" } })
    await expect(addCoAuthors('uuid-sop', ['uuid-omar'])).rejects.toThrow("SOP's department")
  })

  it('throws the database message when it refuses a version delete', async () => {
    invoke.mockResolvedValue({ data: null, error: refused(409, { error: 'not-deletable', message: 'At least one version must remain' }) })
    await expect(deleteSopVersion('uuid-sop', '1')).rejects.toThrow('At least one version must remain')
  })
})

describe('SOP Details', () => {
  it('reads when the SOP was added (Date Added)', () => {
    expect(toSop({ ...row, created_at: '2026-10-20T08:00:00Z' }).createdAt).toBe('2026-10-20T08:00:00Z')
    expect(toSop({ ...row, created_at: undefined })).not.toHaveProperty('createdAt')
  })

  it('saves only the title and description, trimmed, through update_sop_details', async () => {
    rpc.mockResolvedValue({ data: null, error: null })
    await updateSopDetails('sop-1', { title: '  New title  ', description: '  New scope.  ' })
    expect(rpc).toHaveBeenCalledExactlyOnceWith('update_sop_details', { p_sop_id: 'sop-1', p_title: 'New title', p_description: 'New scope.' })
  })

  it('fails when the database refuses (nothing changes)', async () => {
    rpc.mockResolvedValue({ data: null, error: { message: 'Only the main author can change the SOP details' } })
    await expect(updateSopDetails('sop-1', { title: 'T', description: '' })).rejects.toThrow(/main author/)
  })
})

describe('a title already used in the organization (sop_title_taken, 20261208140000)', () => {
  const file = { storagePath: 'uuid-sara/a.pdf', fileName: 'Backup.pdf' }
  const taken = { code: '23505', message: 'sop_title_taken' }

  it('is told apart when adding an SOP and when changing its details', async () => {
    rpc.mockResolvedValue({ data: null, error: taken })
    await expect(createSop({ title: 'Backup', departmentId: 'information-technology', file })).rejects.toBeInstanceOf(SopTitleTakenError)
    await expect(updateSopDetails('sop-1', { title: 'Backup', description: '' })).rejects.toBeInstanceOf(SopTitleTakenError)
  })

  it('is not confused with another refusal or the same message under another code', async () => {
    rpc.mockResolvedValue({ data: null, error: { code: '23514', message: 'sop_title_taken' } })
    await expect(createSop({ title: 'Backup', departmentId: 'information-technology', file })).rejects.not.toBeInstanceOf(SopTitleTakenError)
    rpc.mockResolvedValue({ data: null, error: { code: '23505', message: 'duplicate key value violates unique constraint "sops_organization_id_code_key"' } })
    await expect(updateSopDetails('sop-1', { title: 'Backup', description: '' })).rejects.not.toBeInstanceOf(SopTitleTakenError)
  })
})

