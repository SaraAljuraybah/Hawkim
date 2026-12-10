import { beforeEach, describe, expect, it, vi } from 'vitest'
import { renderToStaticMarkup } from 'react-dom/server'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import type { ComplianceCheck, Sop, SopVersion, User } from '../data/mock/types'
import { sopWorkflowEn } from '../content/workflow.en'
import { SopWorkflowPage } from './SopWorkflowPage'

// Add Reviewers, while the current version still needs its compliance check: unavailable, with the shared Tooltip
// (the same one as the SOP History buttons) and the inline hint kept.
const fixture = vi.hoisted(() => ({ sop: null as Sop | null, userId: 'author', users: [
  { id: 'author', name: 'Main Writer', departmentId: 'home', permissions: ['author'] },
  { id: 'coauthor', name: 'Co Writer', departmentId: 'home', permissions: ['author'] },
] as User[] }))
vi.mock('../hooks/useDocumentTitle', () => ({ useDocumentTitle: () => {} }))
vi.mock('../state/sessionContext', () => ({ useCurrentUser: () => fixture.users.find((user) => user.id === fixture.userId), useSession: () => ({ status: 'signed-in', user: fixture.users.find((user) => user.id === fixture.userId) }) }))
vi.mock('../state/usersContext', () => ({ useUsers: () => ({ users: fixture.users, activeUsers: fixture.users, nameOf: (id: string) => fixture.users.find((user) => user.id === id)?.name ?? id ?? '', getUser: (id: string) => fixture.users.find((user) => user.id === id) }) }))
vi.mock('../state/departmentsContext', () => ({ useDepartments: () => ({ departments: [{ id: 'home', name: 'Home', initials: 'HM', description: '', requiresComplianceCheck: true }], nameOf: () => 'Home', getDepartment: () => undefined }) }))
vi.mock('../state/guidelinesContext', () => ({ useGuidelines: () => ({ current: { version: '4.0' } }) }))
vi.mock('../state/sopsContext', () => ({ useSops: () => ({ sops: [fixture.sop] }) }))

const TIP = 'Run a compliance check for the current version before adding reviewers.'

function version(number: string, uploadedById = 'author'): SopVersion {
  return { version: number, fileName: `v${number}.pdf`, fileType: 'pdf', uploadedAt: `2026-10-2${number}T08:00:00Z`, uploadedById }
}
function check(number: string, status: ComplianceCheck['status'], gvp = '4.0'): ComplianceCheck {
  return { id: `check-${number}-${status}`, sopId: 'test', version: number, status, startedAt: new Date().toISOString(), guideline: { name: 'GVP', version: gvp }, findings: [] }
}
function draft(changes: Partial<Sop> = {}): Sop {
  return { id: 'test', code: 'SOP-1', title: 'Procedure', departmentId: 'home', authorId: 'author', coAuthorIds: ['coauthor'], status: 'draft', version: '1',
    lastUpdated: '2026-10-21', fileName: 'v1.pdf', fileType: 'pdf', versions: [version('1')], reviewers: [], approvers: [], comments: [], timeline: [],
    complianceChecks: [], ...changes }
}
function render() {
  return renderToStaticMarkup(<MemoryRouter initialEntries={['/test']}><Routes><Route path="/:id" element={<SopWorkflowPage />} /></Routes></MemoryRouter>)
}
/** The Reviewers section. */
function reviewers(html = render()) {
  const start = html.indexOf('id="internal-review-title"')
  return html.slice(start, html.indexOf('</section>', start))
}
/** The Add Reviewers button and the tooltip right after it, if any. */
function addReviewers(section = reviewers()) {
  const button = section.match(/<button[^>]*>Add Reviewers<\/button>/)![0]
  const tooltip = section.slice(section.indexOf(button) + button.length).match(/^<span id="([^"]+)" role="tooltip"[^>]*><span[^>]*>([^<]*)<\/span><\/span>/)
  return { button, tooltipId: tooltip?.[1], tooltipText: tooltip?.[2] }
}
function expectBlocked(hint: string) {
  const section = reviewers()
  const { button, tooltipId, tooltipText } = addReviewers(section)
  expect(tooltipText).toBe(TIP)
  // aria-disabled, not disabled: it stays focusable and gets the hover (a disabled button gets no pointer events).
  expect(button).toContain('aria-disabled="true"')
  expect(button).not.toContain('disabled=""')
  expect(button).toContain(`aria-describedby="submit-hint ${tooltipId}"`)
  // The inline message stays, with its specific reason.
  expect(section).toContain(`<p id="submit-hint" class="mb-4 text-sm text-text-gray">${hint}</p>`)
}

beforeEach(() => { fixture.userId = 'author'; fixture.sop = draft() })

describe('the Add Reviewers tooltip while the current version needs a compliance check', () => {
  it('shows the required text above the unavailable button when the version has no check', () => {
    expectBlocked(sopWorkflowEn.actions.checkNeeded)
    // Hidden until hovered, focused or tapped; directly above the button.
    expect(reviewers()).toMatch(/<span id="[^"]+" role="tooltip" hidden="" class="absolute right-0 bottom-full z-20 w-max pb-1.5 max-w-\[15rem\]">/)
  })

  it('looks exactly like the SOP History compliance check tooltip (the same Tooltip component)', () => {
    // A co-author who didn't add the current version sees the History check button's tooltip.
    fixture.userId = 'coauthor'
    const history = render()
    const checkTip = history.match(/<span id="[^"]+" role="tooltip"([^>]*)><span([^>]*)>Restricted to Main Writer \(main author\) or the person who added the current version<\/span>/)!
    fixture.userId = 'author'
    const reviewerTip = reviewers().match(/<span id="[^"]+" role="tooltip"([^>]*)><span([^>]*)>Run a compliance check/)!
    expect(reviewerTip[1]).toBe(checkTip[1])
    expect(reviewerTip[2]).toBe(checkTip[2])
    expect(reviewerTip[2]).toContain('bg-maroon')
    expect(reviewerTip[2]).toContain('text-offwhite')
  })

  it('isn’t satisfied by a completed check of an older version (a new unchecked version brings it back)', () => {
    fixture.sop = draft({ version: '2', versions: [version('1'), version('2')], complianceChecks: [check('1', 'completed')] })
    expectBlocked(sopWorkflowEn.actions.checkNeeded)
  })

  it('stays while the check is running, and after a failed one', () => {
    fixture.sop = draft({ complianceChecks: [check('1', 'running')] })
    expectBlocked(sopWorkflowEn.actions.checkWaiting)
    fixture.sop = draft({ complianceChecks: [check('1', 'failed')] })
    expectBlocked(sopWorkflowEn.actions.checkNeeded)
  })

  it('stays when the version was checked against an older GVP version', () => {
    fixture.sop = draft({ complianceChecks: [check('1', 'completed', '3.0')] })
    expectBlocked(sopWorkflowEn.actions.checkCurrentNeeded.replace('{version}', '4.0'))
  })

  it('is gone once the current version’s check has completed, whatever its result', () => {
    fixture.sop = draft({ complianceChecks: [check('1', 'completed')] })
    const section = reviewers()
    const { button, tooltipId } = addReviewers(section)
    expect(tooltipId).toBeUndefined()
    expect(section).not.toContain(TIP)
    expect(button).not.toMatch(/ (aria-)?disabled="/)
    expect(section).not.toContain('id="submit-hint"')
  })

  it('doesn’t replace another restriction: Returned without a new version keeps its own hint and no tooltip', () => {
    fixture.sop = draft({ status: 'returned' })
    const section = reviewers()
    const { button, tooltipId } = addReviewers(section)
    expect(tooltipId).toBeUndefined()
    expect(section).not.toContain(TIP)
    expect(button).toContain('disabled=""')
    expect(section).toContain(sopWorkflowEn.actions.resubmitHint)
  })

  it('keeps Add Reviewers for the main author only', () => {
    fixture.userId = 'coauthor'
    const section = reviewers()
    expect(section).not.toContain('>Add Reviewers</button>')
    expect(section).not.toContain(TIP)
  })
})
