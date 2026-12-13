import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { renderToStaticMarkup } from 'react-dom/server'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import type { ReactNode } from 'react'
import type { Sop, User } from '../../data/mock/types'
import { acceptInternalReview, acceptReviewExtension, addReviewComment, rejectReviewExtension, requestReviewExtension, currentInternalRound, decideInternalReview, declineInternalReview, deleteReviewComment, editReviewComment, expireUnanswered, removeInternalReviewer, sendNewVersionForReview, startInternalReview } from '../../lib/internalReview'
import { reviewerCanOpenFile, withoutPrivateReviewComments } from '../../lib/reviewAccess'
import { endOfRiyadhDay } from '../../lib/riyadhWorkingDays'
import { addResponse, uploadVersion } from '../../lib/workflow'
import { reviewTasks } from '../../lib/reviews'
import { deriveNotifications } from '../../lib/notifications'
import { internalReviewEn } from '../../content/internalReview.en'
import { sopWorkflowEn } from '../../content/workflow.en'
import { ReviewDueDateField } from './ReviewDueDateField'
import { SubmitDialog } from './SubmitDialog'
import { SopWorkflowPage } from '../../pages/SopWorkflowPage'
import { ReviewPage } from '../../pages/ReviewPage'
import { ComplianceReportPage } from '../../pages/ComplianceReportPage'
// These tests cover the Riyadh working-day policy as it behaves once activated (lib/deadlinePolicy.ts).
// The pending (currently active) backend-compatible behaviour is covered in lib/deadlinePolicy.test.tsx.
// These tests read the full timeline on the author's page; lib/releaseScope.test.tsx covers its release scope.
vi.mock('../../lib/releaseScope', () => ({ visibleTimelineEvents: (events: unknown[]) => events }))
vi.mock('../../lib/deadlinePolicy', () => ({ WORKING_DAY_DEADLINES_ACTIVE: true }))

const fixture = vi.hoisted(() => ({ sop: null as Sop | null, userId: 'author', users: [
  { id: 'author', name: 'Main writer', permissions: ['author', 'reviewer'], departmentId: 'home' },
  { id: 'coauthor', name: 'Contributing writer', permissions: ['author', 'reviewer'], departmentId: 'home' },
  { id: 'reviewer-a', name: 'Reviewer Alpha', permissions: ['reviewer'], departmentId: 'home' },
  { id: 'reviewer-b', name: 'Reviewer Beta', permissions: ['reviewer'], departmentId: 'home' },
  { id: 'external', name: 'External reviewer', permissions: ['reviewer'], departmentId: 'other' },
] as User[], departments: [{ id: 'home', name: 'Home', initials: 'HM', description: '', requiresComplianceCheck: true }] }))
vi.mock('../../state/sessionContext', () => ({ useCurrentUser: () => fixture.users.find((user) => user.id === fixture.userId), useSession: () => ({ status: 'signed-in', user: fixture.users.find((user) => user.id === fixture.userId) }) }))
vi.mock('../../state/usersContext', () => ({ useUsers: () => ({ users: fixture.users, activeUsers: fixture.users, nameOf: (id: string) => fixture.users.find((user) => user.id === id)?.name ?? id ?? '', getUser: (id: string) => fixture.users.find((user) => user.id === id) }) }))
vi.mock('../../state/departmentsContext', () => ({ useDepartments: () => ({ departments: fixture.departments, nameOf: (id: string) => id, getDepartment: () => undefined }) }))
vi.mock('../../state/guidelinesContext', () => ({ useGuidelines: () => ({ current: { version: '4.0' } }) }))
vi.mock('../../state/sopsContext', () => ({ useSops: () => ({ sops: [fixture.sop], removeInternalReviewer: vi.fn(), acceptInternalReview: vi.fn(), declineInternalReview: vi.fn(), decideInternalReview: vi.fn() }) }))
const environment = () => ({ users: fixture.users, departments: fixture.departments })
function draft(): Sop {
  return { id: 'test', code: 'SOP-TEST', title: 'Internal review fixture', description: 'Description retained', departmentId: 'home', version: '1', status: 'draft', lastUpdated: '2026-10-23', authorId: 'author', coAuthorIds: ['coauthor'], fileName: 'test.pdf', fileType: 'pdf', reviewers: [], approvers: [], comments: [], timeline: [], versions: [{ version: '1', fileName: 'test.pdf', fileType: 'pdf', uploadedAt: new Date().toISOString(), uploadedById: 'author' }], complianceChecks: [{ id: 'check', sopId: 'test', version: '1', status: 'completed', startedAt: new Date().toISOString(), guideline: { name: 'GVP', version: '4.0' }, findings: [] }] }
}
function start() { return startInternalReview(draft(), 'author', '4.0', { reviewerIds: ['reviewer-a', 'reviewer-b'], reviewDurationDays: 5 }, environment()) }
function render(page: ReactNode) { return renderToStaticMarkup(<MemoryRouter initialEntries={['/test']}><Routes><Route path="/:id" element={page} /></Routes></MemoryRouter>) }
function accept(sop: Sop, userId: string) {
  const round = currentInternalRound(sop)!
  return acceptInternalReview(sop, userId, round.id, round.assignments.find((item) => item.userId === userId)!.id, environment())
}
function decide(source: Sop, userId: string, decision: 'completed' | 'returned', text?: string) {
  const first = currentInternalRound(source)!, own = first.assignments.find((item) => item.userId === userId)!
  const sop = own.decision === 'pending' ? acceptInternalReview(source, userId, first.id, own.id, environment()) : source
  const round = currentInternalRound(sop)!
  return decideInternalReview(sop, userId, round.id, round.assignments.find((item) => item.userId === userId)!.id, decision, text, environment())
}
/** The visible text of each option in the Select reviewers list. */
function optionNames(html: string): string[] {
  return [...html.matchAll(/<li[^>]*role="option"[^>]*><span[^>]*>([^<]*)<\/span>/g)].map((match) => match[1])
}
/** In every mode the dialog is titled "Submit for Review" (its accessible name) and confirms with "Submit". */
function expectSubmitTexts(html: string) {
  const titleId = html.match(/<dialog[^>]*aria-labelledby="([^"]+)"/)![1]
  expect(html).toContain(`<h2 id="${titleId}" class="text-lg">Submit for Review</h2>`)
  expect(html).toMatch(/<button type="submit"[^>]*>Submit<\/button>/)
}
beforeEach(() => { vi.useFakeTimers({ now: new Date('2026-10-23T12:00:00+03:00') }); fixture.userId = 'author' })
afterEach(() => vi.useRealTimers())

describe('internal parallel review across transitions and detail views', () => {
  it('offers uploading once every reviewer has finished, and sends the checked new version to chosen reviewers', () => {
    const finished = decide(decide(start(), 'reviewer-a', 'completed', 'Fine'), 'reviewer-b', 'returned', 'Revise the safety section')
    fixture.sop = finished
    expect(render(<SopWorkflowPage />)).toContain('>' + sopWorkflowEn.history.upload + '<')
    // Changes Requested: more reviewers can still be asked about this version.
    expect(render(<SopWorkflowPage />).match(/<button[^>]*>Add Reviewers<\/button>/)![0]).not.toMatch(/ (aria-)?disabled="/)
    vi.advanceTimersByTime(1000)
    const uploaded = uploadVersion(finished, 'author', { fileName: 'revised.pdf', fileType: 'pdf' })
    fixture.sop = uploaded
    // The new version isn't checked yet: unavailable (aria-disabled, so its tooltip gets the hover), with the inline hint.
    const page = render(<SopWorkflowPage />)
    const button = page.match(/<button[^>]*>Add Reviewers<\/button>/)![0]
    expect(button).toContain('aria-disabled="true"')
    expect(button).toMatch(/aria-describedby="submit-hint [^"]+"/)
    expect(page).toContain(`>${sopWorkflowEn.actions.checkBeforeReviewers}</span>`)
    const html = renderToStaticMarkup(<SubmitDialog mode="version" sop={uploaded} content={sopWorkflowEn.dialogs} onSubmit={() => {}} onClose={() => {}} />)
    expect(html).toContain(internalReviewEn.submit.versionIntro.replace('{version}', '2'))
    expect(html).not.toContain('A reviewer who already has a request will get this version instead.')
    // Names only: each reviewer's earlier status stays in the Review timeline.
    expect(optionNames(html)).toEqual(['Reviewer Alpha', 'Reviewer Beta'])
    expect(html).not.toContain(' · ')
    expectSubmitTexts(html)
  })
  it('offers Add Reviewers and Send Again when one reviewer returned it and the other expired (Changes Requested)', () => {
    const returned = decide(start(), 'reviewer-a', 'returned', 'Send it to the external reviewer, it is their specialty')
    const sop = expireUnanswered(returned, Date.parse(endOfRiyadhDay('2026-10-26')))
    expect(currentInternalRound(sop)!.status).toBe('changes-requested')
    fixture.sop = sop
    const html = render(<SopWorkflowPage />)
    expect(html.match(/<button[^>]*>Add Reviewers<\/button>/)![0]).not.toMatch(/ (aria-)?disabled="/)
    expect(html).toContain(internalReviewEn.panel.sendAgain.label.replace('{name}', 'Reviewer Beta'))
    // Add Reviewers may include other departments: a reviewer from the SOP's department has finished,
    // so the dialog doesn't say they have to wait.
    const dialog = renderToStaticMarkup(<SubmitDialog mode="add" sop={sop} content={sopWorkflowEn.dialogs} onSubmit={() => {}} onClose={() => {}} />)
    expect(dialog).toContain(internalReviewEn.submit.addIntro.replace('{version}', '1'))
    expect(dialog).not.toContain(internalReviewEn.submit.homeFirst.split('{department}')[0])
    fixture.userId = 'coauthor'
    expect(render(<SopWorkflowPage />)).not.toContain('>Add Reviewers</button>')
  })
  it('offers the Submit for review dialog for the same version with only reviewers who can be asked again', () => {
    const started = start(), round = currentInternalRound(started)!
    const sop = declineInternalReview(started, 'reviewer-a', round.id, round.assignments[0].id, 'On leave', environment())
    fixture.sop = sop
    expect(render(<SopWorkflowPage />)).toContain('>' + sopWorkflowEn.actions.submit + '<')
    const html = renderToStaticMarkup(<SubmitDialog mode="add" sop={sop} content={sopWorkflowEn.dialogs} onSubmit={() => {}} onClose={() => {}} />)
    expect(html).toContain(internalReviewEn.submit.addIntro.replace('{version}', '1'))
    expect(optionNames(html)).toEqual(['Reviewer Alpha'])
    expectSubmitTexts(html)
    fixture.userId = 'coauthor'
    expect(render(<SopWorkflowPage />)).not.toContain('>' + sopWorkflowEn.actions.submit + '<')
  })
  it('shows every request in the author page table, while the review page and the timeline keep the declined request', () => {
    const started = start(), round = currentInternalRound(started)!
    fixture.sop = declineInternalReview(started, 'reviewer-a', round.id, round.assignments[0].id, 'On leave', environment())
    const heading = (name: string) => `<h3 class="text-base font-semibold text-maroon">${name}</h3>`
    const author = render(<SopWorkflowPage />)
    const panel = author.slice(author.indexOf('id="internal-review-title"'), author.indexOf(sopWorkflowEn.timeline.title))
    for (const name of ['Reviewer Alpha', 'Reviewer Beta']) expect(panel).toMatch(new RegExp(`<th scope="row"[^>]*>(?:<button[^>]*>)?${name}<`))
    expect(panel).toContain('</span>Declined</span>')
    expect(author).toContain('>' + sopWorkflowEn.timeline.events['review-declined'] + '<')
    fixture.userId = 'reviewer-b'
    expect(render(<ReviewPage />)).toContain(heading('Reviewer Alpha'))
  })
  it('keeps decision comments out of the Reviewers table, and in the author page timeline', () => {
    fixture.sop = decide(decide(start(), 'reviewer-a', 'completed', 'All sections are clear'), 'reviewer-b', 'returned', 'Revise the safety section')
    const author = render(<SopWorkflowPage />)
    const panel = author.slice(author.indexOf('id="internal-review-title"'), author.indexOf('id="comments-title"'))
    expect(panel).toContain('Version 1 (Current)')
    for (const text of ['Request sent ', 'Decision submitted ', 'All sections are clear', 'Revise the safety section']) expect(panel).not.toContain(text)
    const events = sopWorkflowEn.timeline.events
    for (const label of [events.submitted, events['review-accepted'], events['review-completed'], events['review-changes-requested']]) expect(author).toContain('>' + label + '<')
    for (const comment of ['All sections are clear', 'Revise the safety section']) expect(author).toContain(comment)
  })
  it('leaves Response out of the Reviewers header when the comments are on reviewer rows', () => {
    fixture.sop = decide(start(), 'reviewer-a', 'returned', 'Revise the safety section')
    expect(render(<SopWorkflowPage />)).not.toContain('Response</button>')
  })
  it('keeps unassigned users outside the Author and Reviewer detail views', () => {
    fixture.sop = start()
    fixture.userId = 'external'
    expect(render(<SopWorkflowPage />)).not.toContain('Description retained')
    expect(render(<ReviewPage />)).not.toContain('Description retained')
  })
  it('keeps searchable eligible reviewers with a fixed response date, review duration and comments', () => {
    const html = renderToStaticMarkup(<SubmitDialog sop={draft()} content={sopWorkflowEn.dialogs} onSubmit={() => {}} onClose={() => {}} />)
    expectSubmitTexts(html)
    expect(html).not.toContain('Request reviews')
    expect(html).not.toContain('Send review requests')
    expect(html).not.toContain('Request internal reviews')
    expect(html).not.toContain('Internal reviewers')
    expect(html).not.toContain('Select eligible reviewers from the SOP department. All selected reviewers receive their tasks together.')
    const trigger = html.match(/<input[^>]*role="combobox"[^>]*>/)?.[0]
    expect(trigger).toContain('aria-expanded="false"')
    const reviewerPanel = html.match(/<ul[^>]*role="listbox"[^>]*aria-label="Reviewers"[^>]*>/)?.[0]
    expect(reviewerPanel).toContain('aria-label="Reviewers"')
    expect(reviewerPanel).toContain('hidden=""')
    expect(html).toContain('Reviewer Alpha')
    expect(html).toContain('Reviewer Beta')
    for (const name of ['Main writer', 'Contributing writer', 'External reviewer', 'Reviewer 1']) expect(html).not.toContain(name)
    expect(html).not.toContain('Response Deadline')
    expect(html).not.toContain('23:59:59.999')
    const duration = html.match(/<input[^>]*name="reviewDurationDays"[^>]*>/)![0]
    expect(duration).toContain('type="number"')
    expect(duration).toContain('min="1"')
    expect(duration).toContain('max="3650"')
    expect(duration).toContain('aria-describedby=')
    expect(html).toContain('Review Duration in Working Days (Optional)')
    expect(html).toContain(internalReviewEn.submit.durationHelp.replace('{count}', '2'))
    expect(html).not.toContain('withdrawn automatically')
    expect(html).not.toContain('has to finish after they accept')
    expect(html).not.toContain('type="date"')
    expect(html).not.toContain('name="reviewerDueDate-')
    expect(html).toContain(sopWorkflowEn.dialogs.submit.note.label)
    expect(html).not.toContain('name="reviewRequestDueDate"')
    expect(html).toContain('name="note"')
  })
  it('activates both review pages and tasks without routing or approval controls', () => {
    fixture.sop = start()
    for (const userId of ['reviewer-a', 'reviewer-b']) {
      fixture.userId = userId
      expect(reviewTasks(userId, [fixture.sop])[0].group).toBe('todo')
      const html = render(<ReviewPage />)
      expect(html).toContain('>Accept Review<')
      expect(html).toContain('>Decline Review<')
      expect(html).not.toContain('>Complete Review<')
      fixture.sop = accept(fixture.sop, userId)
      const accepted = render(<ReviewPage />)
      expect(accepted).toContain('>Complete Review<')
      expect(accepted).toContain('>Return to Author<')
      expect(accepted).not.toContain('>Accept Review<')

      expect(html).toContain('Description retained')
      expect(html).not.toContain('Route to Another Department')
      expect(html).not.toContain('Forward to reviewer')
      expect(html).not.toContain('>Approve<')
    }
  })
  it('allows only the main author to see Remove reviewer controls and keeps return history after a new version', () => {
    const original = start()
    fixture.sop = original
    expect(render(<SopWorkflowPage />)).toContain('aria-label="Remove Reviewer Alpha from this review"')
    expect(render(<SopWorkflowPage />)).not.toContain('Cancel review request')
    fixture.userId = 'coauthor'
    expect(render(<SopWorkflowPage />)).not.toContain('aria-label="Remove Reviewer Alpha from this review"')
    fixture.userId = 'author'
    const returned = decide(decide(original, 'reviewer-a', 'completed', 'Checked version one'), 'reviewer-b', 'returned', 'Revise the safety section')
    const history = JSON.stringify(returned.internalReviewRounds)
    vi.advanceTimersByTime(1000)
    const revised = uploadVersion(returned, 'author', { fileName: 'revised.pdf', fileType: 'pdf' })
    revised.complianceChecks = [...revised.complianceChecks, { ...draft().complianceChecks[0], id: 'check-new', version: revised.version }]
    fixture.sop = sendNewVersionForReview(revised, 'author', '4.0', { reviewerIds: ['reviewer-a', 'reviewer-b'] }, environment())
    expect(JSON.stringify(fixture.sop.internalReviewRounds?.slice(0, -1))).toBe(history)
    const html = render(<SopWorkflowPage />)
    expect(html).toContain('Checked version one')
    expect(html).toContain('Revise the safety section')
    expect(html).toContain('v1')
    expect(html).toContain('v2')
    expect(fixture.sop.description).toBe('Description retained')
  })
  it('removes actionable tasks after every reviewer is removed and goes back to Draft without counting reviews', () => {
    let sop = start()
    const round = currentInternalRound(sop)!
    for (const assignment of round.assignments) sop = removeInternalReviewer(sop, 'author', round.id, assignment.id, 'No longer needed', environment())
    fixture.sop = sop
    expect(sop.status).toBe('draft')
    expect(currentInternalRound(sop)!.status).toBe('closed')
    for (const userId of ['reviewer-a', 'reviewer-b']) {
      expect(reviewTasks(userId, [sop]).every((task) => task.group !== 'todo')).toBe(true)
      expect(deriveNotifications(userId, { sops: [sop], requests: [], now: Date.now() }).some((item) => item.type === 'due-soon' || item.type === 'overdue')).toBe(false)
      fixture.userId = userId
      const html = render(<ReviewPage />)
      expect(html).not.toContain('>Complete Review<')
      expect(html).not.toContain('>Return to Author<')
    }
  })
  it('shows the main Author as next actor after all successful reviews without an approval task', () => {
    fixture.sop = decide(decide(start(), 'reviewer-b', 'completed'), 'reviewer-a', 'completed')
    const html = render(<SopWorkflowPage />)
    // The author's Workflow status box shows only the steps; the timeline records that reviews are complete.
    expect(html).not.toContain('Awaiting the next Author action')
    expect(html).toContain('>' + sopWorkflowEn.timeline.events['internal-review-completed'] + '<')
    // The review page's box still shows the summary and the next actor.
    fixture.userId = 'reviewer-a'
    expect(render(<ReviewPage />)).toContain('Awaiting the next Author action')
    expect(fixture.sop.status).toBe('in-review')
    expect(fixture.sop.approvers).toEqual([])
    expect(fixture.sop.timeline.some((event) => event.type === 'forwarded-to-approver')).toBe(false)
  })
})

describe('historical review pages cannot reveal a later unassigned version', () => {
  it('keeps former reviewer history and report access scoped while the newly assigned reviewer can work', () => {
    let sop = start()
    const round = currentInternalRound(sop)!
    sop = removeInternalReviewer(sop, 'author', round.id, round.assignments[0].id, 'No longer needed', environment())
    sop = decide(sop, 'reviewer-b', 'returned', 'Revise version one')
    const history = JSON.stringify(sop.internalReviewRounds)
    vi.advanceTimersByTime(1000)
    const revised = uploadVersion(sop, 'author', { fileName: 'private-revision.docx', fileType: 'docx', fileUrl: '/private-v2.docx' })
    revised.complianceChecks = [...revised.complianceChecks, { ...draft().complianceChecks[0], id: 'private-check', version: revised.version, guideline: { name: 'Private v2 guideline', version: '4.0' } }]
    fixture.sop = sendNewVersionForReview(revised, 'author', '4.0', { reviewerIds: ['reviewer-b'] }, environment())
    expect(currentInternalRound(fixture.sop)!.assignments.map((assignment) => assignment.userId)).toEqual(['reviewer-b'])
    fixture.userId = 'reviewer-a'
    const detail = render(<ReviewPage />)
    // PBI 30: removed before accepting, so never the file (the database also takes the SOP away).
    expect(detail).not.toContain('test.pdf')
    expect(detail).not.toContain(internalReviewEn.fileAfterAccepting)
    expect(detail).toContain('Removed')
    expect(detail).not.toContain('private-revision')
    expect(detail).not.toContain('/private-v2')
    // v1 is a PDF: a Word preview here would be v2's file (its link is never rendered).
    expect(detail).not.toContain('(Word document preview)')
    expect(detail).not.toContain('Private v2 guideline')
    expect(detail).not.toContain('>Complete Review<')
    expect(detail).not.toContain('>Return to Author<')
    const report = render(<ComplianceReportPage audience="reviewer" />)
    expect(report).toContain('>v1</dd>')
    expect(report).not.toContain('>v2</dd>')
    expect(report).not.toContain('value="2"')
    expect(report).not.toContain('Private v2 guideline')
    fixture.userId = 'reviewer-b'
    const pending = render(<ReviewPage />)
    expect(pending).toContain('>Accept Review<')
    // PBI 30: pending, so no file yet; accepted, v2's file (its Word preview, named for v2).
    expect(pending).not.toContain('(Word document preview)')
    expect(pending).toContain(internalReviewEn.fileAfterAccepting)
    fixture.sop = accept(fixture.sop, 'reviewer-b')
    expect(render(<ReviewPage />)).toMatch(/aria-label="[^"]*\(Word document preview\)"/)
    expect(JSON.stringify(fixture.sop.internalReviewRounds!.slice(0, -1))).toBe(history)
  })
})

// The response stage of the date field stays for a rollback of working-day deadlines; no dialog uses it now.
describe('the response stage of the review date field', () => {
  const fieldText = { ...sopWorkflowEn.dialogs.submit.reviewDate, label: 'Response Deadline', help: undefined, duration: 'Time to respond: {duration} · Due {date}' }
  const closeLabel = 'Close message'
  const field = (value: string, error?: string) => renderToStaticMarkup(
    <ReviewDueDateField name="reviewRequestDueDate" stage="response" text={fieldText} value={value} error={error} closeLabel={closeLabel} onChange={() => {}} />)
  it('counts the time to respond from the moment it is sent before 4:00 PM, and today is selectable', () => {
    vi.setSystemTime(new Date('2026-10-26T14:00:00.000+03:00'))
    const html = field('2026-10-27')
    expect(html).toContain('min="2026-10-26"')
    expect(html).toContain('Time to respond: 1 day 9 hours')
  })
  it('counts from 8:00 AM the next day from 4:00 PM, and today is no longer selectable', () => {
    vi.setSystemTime(new Date('2026-10-26T16:40:00.000+03:00'))
    expect(field('2026-10-27')).toContain('Time to respond: 15 hours 59 minutes')
    expect(field('2026-10-27')).toContain('min="2026-10-27"')
    expect(field('2026-10-26')).not.toContain('Time to respond')
  })
  it('counts from 8:00 AM the same day before 8:00 AM', () => {
    vi.setSystemTime(new Date('2026-10-26T06:30:00.000+03:00'))
    expect(field('2026-10-26')).toContain('min="2026-10-26"')
    expect(field('2026-10-26')).toContain('Time to respond: 15 hours 59 minutes')
  })
  it('shows the date error in an announced pop-up with a close button instead of under the field', () => {
    vi.setSystemTime(new Date('2026-10-26T16:40:00.000+03:00'))
    const html = field('2026-10-26', 'Invalid date.')
    const popup = html.match(/<div[^>]*role="alert"[^>]*>/)![0]
    const popupId = popup.match(/id="([^"]+)"/)![1]
    const input = html.match(/<input[^>]*type="date"[^>]*>/)![0]
    expect(html).toContain('>Invalid date.<')
    expect(html).toContain(`aria-label="${closeLabel}"`)
    expect(input).toContain('aria-invalid="true"')
    expect(input).toContain(popupId)
    // No inline error under the field.
    expect(html).not.toContain('-error"')
    expect(field('2026-10-27')).not.toContain('role="alert"')
  })
  it('keeps the inline error for other due date fields', () => {
    const html = renderToStaticMarkup(<ReviewDueDateField name="reviewDueDate" text={sopWorkflowEn.dialogs.submit.reviewDate} value="" error="Choose a date" onChange={() => {}} />)
    expect(html).not.toContain('role="alert"')
    expect(html).toContain('Choose a date')
  })
})

describe("author's SOP page layout", () => {
  /** From the page title to the Workflow status box: the header (and the description). */
  const header = (html: string) => html.slice(html.indexOf('<h1'), html.indexOf('id="tracker-title"'))
  it('shows no status badge in the header; the review page keeps its badge', () => {
    fixture.sop = start()
    const author = header(render(<SopWorkflowPage />))
    expect(author).toContain('>v1<')
    expect(author).not.toContain('>In Review<')
    fixture.userId = 'reviewer-a'
    expect(header(render(<ReviewPage />))).toContain('>In Review<')
  })
  it('orders the boxes Workflow status, Authors, SOP history, Compliance, Reviewers, Review timeline', () => {
    fixture.sop = start()
    const html = render(<SopWorkflowPage />)
    const ids = ['tracker-title', 'authors-title', 'history-title', 'compliance-title', 'internal-review-title', 'timeline-title']
    const positions = ids.map((id) => html.indexOf(`<h2 id="${id}"`))
    expect(positions.every((position) => position > 0)).toBe(true)
    expect([...positions].sort((a, b) => a - b)).toEqual(positions)
    expect(html.match(/<h1[\s>]/g)).toHaveLength(1)
  })
  it('titles the review requests box "Reviewers" on the author page and keeps "Internal Review Requests" on the review page', () => {
    fixture.sop = start()
    const heading = (title: string) => new RegExp(`<h2 id="internal-review-title" tabindex="-1"[^>]*>${title}</h2>`)
    const author = render(<SopWorkflowPage />)
    expect(author).toMatch(heading('Reviewers'))
    expect(author).toContain('aria-labelledby="internal-review-title"')
    expect(author).not.toContain('Internal Review Requests')
    fixture.userId = 'reviewer-a'
    expect(render(<ReviewPage />)).toMatch(heading('Internal Review Requests'))
  })
})

describe('PBI 30: what a reviewer sees, and comments while reviewing', () => {
  const requestOf = (sop: Sop, userId: string) => currentInternalRound(sop)!.assignments.find((item) => item.userId === userId)!
  const fileOpen = (sop: Sop, userId: string) => reviewerCanOpenFile(sop, userId, '1')

  it('shows a pending reviewer the SOP and their request, not the file, the compliance result or the comments', () => {
    fixture.sop = start()
    fixture.userId = 'reviewer-a'
    const html = render(<ReviewPage />)
    expect(html).toContain('>Accept Review<')
    expect(html).toContain('Internal review fixture')
    expect(html).toContain(internalReviewEn.fileAfterAccepting)
    expect(html).not.toContain('test.pdf')
    expect(html).not.toContain('id="compliance-title"')
    expect(html).not.toContain('id="comments-title"')
  })

  it('opens the file while accepted and keeps it after Complete or Return, never after Decline or removal', () => {
    const sop = start()
    expect(fileOpen(sop, 'reviewer-a')).toBe(false)
    expect(fileOpen(accept(sop, 'reviewer-a'), 'reviewer-a')).toBe(true)
    expect(fileOpen(decide(sop, 'reviewer-a', 'completed'), 'reviewer-a')).toBe(true)
    expect(fileOpen(decide(sop, 'reviewer-a', 'returned', 'Fix it'), 'reviewer-a')).toBe(true)
    const round = currentInternalRound(sop)!
    expect(fileOpen(declineInternalReview(sop, 'reviewer-a', round.id, requestOf(sop, 'reviewer-a').id, 'Busy', environment()), 'reviewer-a')).toBe(false)
    expect(fileOpen(removeInternalReviewer(accept(sop, 'reviewer-a'), 'author', round.id, requestOf(sop, 'reviewer-a').id, 'Not needed', environment()), 'reviewer-a')).toBe(false)
    expect(fileOpen(sop, 'author')).toBe(true)
    fixture.sop = accept(sop, 'reviewer-a')
    fixture.userId = 'reviewer-a'
    const html = render(<ReviewPage />)
    expect(html).toContain('test.pdf')
    expect(html).not.toContain(internalReviewEn.fileAfterAccepting)
  })

  it('lets an accepted reviewer add, edit and delete their own comments, private until they decide, then locked', () => {
    const env = environment()
    const pending = start()
    expect(() => addReviewComment(pending, 'reviewer-a', requestOf(pending, 'reviewer-a').id, 'Too early', env)).toThrow(/Accept the review/)
    let sop = accept(start(), 'reviewer-a')
    const id = requestOf(sop, 'reviewer-a').id
    expect(() => addReviewComment(sop, 'reviewer-a', id, '   ', env)).toThrow(/1000 characters/)
    expect(() => addReviewComment(sop, 'reviewer-a', id, 'x'.repeat(1001), env)).toThrow(/1000 characters/)
    expect(() => addReviewComment(sop, 'reviewer-b', id, 'Not mine', env)).toThrow()
    sop = addReviewComment(sop, 'reviewer-a', id, '  Point one  ', env)
    sop = addReviewComment(sop, 'reviewer-a', id, 'Point two', env)
    const [first, second] = sop.comments
    expect(first).toMatchObject({ text: 'Point one', role: 'reviewer', version: '1', reviewAssignmentId: id })
    expect(() => editReviewComment(sop, 'reviewer-b', first.id, 'Mine now', env)).toThrow(/doesn't exist/)
    sop = editReviewComment(sop, 'reviewer-a', first.id, ' Point one, edited ', env)
    sop = deleteReviewComment(sop, 'reviewer-a', second.id, env)
    expect(sop.comments.map((comment) => comment.text)).toEqual(['Point one, edited'])

    // Only the reviewer, until they decide.
    expect(withoutPrivateReviewComments(sop, 'reviewer-a').comments).toHaveLength(1)
    for (const other of ['author', 'coauthor', 'reviewer-b']) expect(withoutPrivateReviewComments(sop, other).comments).toEqual([])
    fixture.sop = sop
    fixture.userId = 'reviewer-a'
    const html = render(<ReviewPage />)
    expect(html).toContain('>' + internalReviewEn.reviewerComments.title + '<')
    expect(html).toContain('>' + internalReviewEn.reviewerComments.add + '<')
    expect(html).toContain('aria-label="Edit your comment from')
    expect(html.split('Point one, edited').length - 1).toBe(1)

    // Completed: locked, and the main author and co-authors read them.
    const decided = decide(sop, 'reviewer-a', 'completed', 'All good')
    expect(() => editReviewComment(decided, 'reviewer-a', first.id, 'Later', env)).toThrow(/locked/)
    expect(() => deleteReviewComment(decided, 'reviewer-a', first.id, env)).toThrow(/locked/)
    for (const reader of ['author', 'coauthor']) expect(withoutPrivateReviewComments(decided, reader).comments.map((comment) => comment.text)).toEqual(['Point one, edited', 'All good'])
    expect(withoutPrivateReviewComments(decided, 'reviewer-b').comments).toEqual([])
    fixture.sop = decided
    const after = render(<ReviewPage />)
    expect(after).not.toContain('>' + internalReviewEn.reviewerComments.add + '<')
    expect(after).toContain('Point one, edited')
  })
})

describe('PBI 31 and 32: extension requests', () => {
  const requestOf = (sop: Sop, userId: string) => currentInternalRound(sop)!.assignments.find((item) => item.userId === userId)!
  // A working day two weeks after the reviewer's current deadline.
  const later = (sop: Sop) => {
    const due = new Date(requestOf(sop, 'reviewer-a').reviewDueAt!)
    const date = new Date(due.getTime() + 14 * 24 * 60 * 60 * 1000)
    while (date.getUTCDay() === 5 || date.getUTCDay() === 6) date.setUTCDate(date.getUTCDate() + 1)
    return date.toISOString().slice(0, 10)
  }
  const asked = () => {
    const sop = accept(start(), 'reviewer-a')
    return requestReviewExtension(sop, 'reviewer-a', requestOf(sop, 'reviewer-a').id, later(sop), 'Need more time', environment())
  }
  const extensionOf = (sop: Sop) => requestOf(sop, 'reviewer-a').extensionRequests!.at(-1)!

  it('offers Request Extension to an accepted reviewer only, then shows the open request instead', () => {
    fixture.userId = 'reviewer-a'
    fixture.sop = start()
    expect(render(<ReviewPage />)).not.toContain('>' + internalReviewEn.extension.request + '<')
    fixture.sop = accept(start(), 'reviewer-a')
    expect(render(<ReviewPage />)).toContain('>' + internalReviewEn.extension.request + '<')
    fixture.sop = asked()
    const html = render(<ReviewPage />)
    expect(html).not.toContain('>' + internalReviewEn.extension.request + '<')
    expect(html).toContain('You asked to extend your review deadline to')
  })

  it('shows the main author the request with Accept and Reject; co-authors see it without the buttons; other reviewers never', () => {
    fixture.sop = asked()
    fixture.userId = 'author'
    const page = render(<SopWorkflowPage />)
    expect(page).toContain('>' + internalReviewEn.extensions.title + '<')
    expect(page).toContain('Reviewer Alpha asks to extend their review deadline from')
    expect(page).toContain('Reason: Need more time')
    expect(page).toContain('aria-label="Accept the extension request from Reviewer Alpha"')
    expect(page).toContain('aria-label="Reject the extension request from Reviewer Alpha"')
    fixture.userId = 'coauthor'
    const coauthor = render(<SopWorkflowPage />)
    expect(coauthor).toContain('>' + internalReviewEn.extensions.title + '<')
    expect(coauthor).not.toContain('aria-label="Accept the extension request from Reviewer Alpha"')
  })

  it('shows the reviewer a rejection with its justification, and lets them ask again', () => {
    const sop = asked()
    fixture.sop = rejectReviewExtension(sop, 'author', extensionOf(sop).id, 'The release date is fixed', environment())
    fixture.userId = 'reviewer-a'
    const html = render(<ReviewPage />)
    expect(html).toContain('The author rejected your request to extend the review deadline to')
    expect(html).toContain('Justification: The release date is fixed')
    expect(html).toContain('>' + internalReviewEn.extension.request + '<')
    fixture.userId = 'author'
    expect(render(<SopWorkflowPage />)).not.toContain('>' + internalReviewEn.extensions.title + '<')
  })

  it("accepting moves the reviewer's deadline to the requested date", () => {
    const sop = asked()
    const accepted = acceptReviewExtension(sop, 'author', extensionOf(sop).id, environment())
    expect(requestOf(accepted, 'reviewer-a').reviewDueAt).toBe(endOfRiyadhDay(later(sop)))
    fixture.sop = accepted
    fixture.userId = 'reviewer-a'
    expect(render(<ReviewPage />)).toContain('The author accepted your request. Your review deadline is now')
  })
})

describe('PBI 33: the author reads and replies to reviewer comments', () => {
  const requestOf = (sop: Sop, userId: string) => currentInternalRound(sop)!.assignments.find((item) => item.userId === userId)!
  /** reviewer-a completes with only comments written while reviewing; reviewer-b returns with a comment. */
  const reviewed = () => {
    let sop = accept(start(), 'reviewer-a')
    sop = addReviewComment(sop, 'reviewer-a', requestOf(sop, 'reviewer-a').id, 'First line\nSecond line', environment())
    sop = decideInternalReview(sop, 'reviewer-a', currentInternalRound(sop)!.id, requestOf(sop, 'reviewer-a').id, 'completed', undefined, environment())
    return decide(sop, 'reviewer-b', 'returned', 'Revise the safety section')
  }

  it('shows a Comments section with each comment the author may read, by version, keeping line breaks', () => {
    fixture.sop = withoutPrivateReviewComments(reviewed(), 'author')
    fixture.userId = 'author'
    const page = render(<SopWorkflowPage />)
    const comments = page.slice(page.indexOf('id="comments-title"'), page.indexOf('id="timeline-title"'))
    expect(comments).toContain('>' + sopWorkflowEn.comments.title + '<')
    expect(comments).toContain('First line\nSecond line')
    expect(comments).toContain('Revise the safety section')
    expect(comments).toContain('whitespace-pre-wrap')
    expect(comments).toContain('Reviewer Alpha')
    expect(comments).toContain('>' + sopWorkflowEn.comments.versionHeading.replace('{version}', '1') + '<')
  })

  it("never shows an accepted reviewer's private comments to the author", () => {
    let sop = accept(start(), 'reviewer-a')
    sop = addReviewComment(sop, 'reviewer-a', requestOf(sop, 'reviewer-a').id, 'Still private', environment())
    fixture.sop = withoutPrivateReviewComments(sop, 'author')
    fixture.userId = 'author'
    expect(render(<SopWorkflowPage />)).not.toContain('Still private')
  })

  it('offers Reply to Everyone in the header and one Reply per reviewer, to the main author and co-authors', () => {
    fixture.sop = withoutPrivateReviewComments(reviewed(), 'author')
    for (const userId of ['author', 'coauthor']) {
      fixture.userId = userId
      const page = render(<SopWorkflowPage />)
      expect(page).toContain('>' + sopWorkflowEn.comments.replyAll + '</button>')
      expect(page.match(/aria-label="Reply to Reviewer Alpha"/g)).toHaveLength(1)
      expect(page.match(/aria-label="Reply to Reviewer Beta"/g)).toHaveLength(1)
    }
  })

  it('offers no reply once the SOP is published', () => {
    fixture.sop = { ...withoutPrivateReviewComments(reviewed(), 'author'), status: 'published' }
    fixture.userId = 'author'
    const page = render(<SopWorkflowPage />)
    expect(page).not.toContain('>' + sopWorkflowEn.comments.replyAll + '</button>')
    expect(page).not.toContain('aria-label="Reply to Reviewer')
  })

  it('replies to one reviewer who left only comments while reviewing, once they decided', () => {
    const sop = reviewed()
    const replied = addResponse(sop, 'coauthor', 'Thanks, fixed', requestOf(sop, 'reviewer-a').id)
    expect(replied.timeline.at(-1)).toMatchObject({ type: 'response', recipientIds: ['reviewer-a'], note: 'Thanks, fixed' })
    let accepted = accept(start(), 'reviewer-a')
    accepted = addReviewComment(accepted, 'reviewer-a', requestOf(accepted, 'reviewer-a').id, 'Draft', environment())
    expect(() => addResponse(accepted, 'author', 'Too early', requestOf(accepted, 'reviewer-a').id)).toThrow('This reviewer left no comments to respond to')
  })

  it("lists Review completed and Returned with comments on the author's Review Timeline", () => {
    fixture.sop = withoutPrivateReviewComments(reviewed(), 'author')
    fixture.userId = 'author'
    const page = render(<SopWorkflowPage />)
    const timeline = page.slice(page.indexOf('id="timeline-title"'))
    for (const label of [sopWorkflowEn.timeline.events['review-completed'], sopWorkflowEn.timeline.events['review-changes-requested']]) expect(timeline).toContain('>' + label + '<')
  })
})
