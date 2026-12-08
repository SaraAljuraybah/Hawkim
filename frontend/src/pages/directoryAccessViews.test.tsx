import { beforeEach, describe, expect, it, vi } from 'vitest'
import { renderToStaticMarkup } from 'react-dom/server'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import type { ReactNode } from 'react'
import type { Department, Sop, User, UserRequest } from '../data/mock/types'
import { MySopsPage } from './MySopsPage'
import { UploadSopPage } from './UploadSopPage'
import { SopsPage } from './SopsPage'
import { SopDetailPage } from './SopDetailPage'
import { SopWorkflowPage } from './SopWorkflowPage'
import { ReviewPage } from './ReviewPage'
import { DashboardPage } from './DashboardPage'
import { DepartmentSwitcher } from '../components/layout/DepartmentSwitcher'
import { appShellEn } from '../content/app.en'
import { approvalEn } from '../content/approval.en'
import { internalReviewEn } from '../content/internalReview.en'
import { reviewsEn } from '../content/reviews.en'
import { sopWorkflowEn } from '../content/workflow.en'
import { todayIsoDate } from '../lib/format'

const fixture = vi.hoisted(() => ({
  user: { id: 'visitor', name: 'Visitor', initials: 'VV', email: 'v@example.test', departmentId: 'home', permissions: ['author', 'reviewer', 'approver'] } as User,
  // Every department is in a division (20261124120000).
  home: { id: 'home', name: 'Home Department', initials: 'HM', description: '', divisionId: 'home-division', divisionName: 'Home Division' } as Department,
  other: { id: 'other', name: 'Foreign Directory', initials: 'OT', description: '', divisionId: 'foreign-division', divisionName: 'Foreign Division' } as Department,
  requests: [] as UserRequest[], sops: [] as Sop[],
}))
vi.mock('../state/sessionContext', () => ({ useCurrentUser: () => fixture.user, useSession: () => ({ status: 'signed-in', user: fixture.user }) }))
vi.mock('../state/activeDepartmentContext', () => ({ useActiveDepartment: () => ({
  activeDepartment: fixture.other, homeDepartment: fixture.home, directoryDepartments: [fixture.home, fixture.other], setActiveDepartment: vi.fn(),
}) }))
vi.mock('../state/requestsContext', () => ({
  useMyRequests: () => fixture.requests.filter((request) => request.requesterId === fixture.user.id),
  useRequests: () => ({ requests: fixture.requests }),
}))
vi.mock('../state/sopsContext', () => ({ useSops: () => ({ sops: fixture.sops, addDraft: vi.fn() }) }))
vi.mock('../state/usersContext', () => ({ useUsers: () => ({ users: [fixture.user], activeUsers: [fixture.user], nameOf: (id: string) => id, getUser: (id: string) => id === fixture.user.id ? fixture.user : undefined }) }))
vi.mock('../state/departmentsContext', () => ({ useDepartments: () => ({
  departments: [fixture.home, fixture.other], activeDepartments: [fixture.home, fixture.other],
  nameOf: (id: string) => id === 'home' ? fixture.home.name : fixture.other.name,
  getDepartment: (id: string) => [fixture.home, fixture.other].find((department) => department.id === id),
}) }))
vi.mock('../state/guidelinesContext', () => ({ useGuidelines: () => ({ current: { version: '4.0' }, getRequirement: () => undefined }) }))

const grant = (status: UserRequest['status']): UserRequest => ({ id: 'access', type: 'department-access', departmentId: 'other', requesterId: 'visitor', title: 'Access', description: '', status, createdAt: '2026-10-23' })
function sop(id: string, departmentId: string, status: Sop['status'], authorId = 'writer'): Sop {
  return { id, code: id, title: id, departmentId, status, authorId, coAuthorIds: [], version: '1', lastUpdated: '2026-10-23', description: 'Confidential multiline description', fileName: id + '.docx', fileType: 'docx', fileUrl: '/files/' + id + '.docx', versions: [], reviewers: [], approvers: [], timeline: [], comments: [], complianceChecks: [] }
}
function render(page: ReactNode, url = '/test') {
  return renderToStaticMarkup(<MemoryRouter initialEntries={[url]}><Routes><Route path="/:id" element={page} /></Routes></MemoryRouter>)
}
beforeEach(() => {
  fixture.user.permissions = ['author', 'reviewer', 'approver']
  fixture.requests = [grant('approved')]
  fixture.sops = [
    sop('home-owned', 'home', 'draft', 'visitor'), sop('foreign-owned', 'other', 'draft', 'visitor'), sop('foreign-private', 'other', 'draft'),
    sop('foreign-published', 'other', 'published'),
    { ...sop('foreign-reviewed', 'other', 'published'), reviewers: [{ userId: 'visitor', decision: 'completed' }] },
  ]
})

describe('directory selection never changes authoring or membership context', () => {
  it('keeps My SOPs home-scoped even with an approved foreign directory selected', () => {
    const html = render(<MySopsPage />)
    expect(html).toContain('home-owned')
    expect(html).toContain('Home Department')
    expect(html).not.toContain('foreign-owned')
    expect(html).not.toContain('foreign-private')
    expect(html).not.toContain('Foreign Directory')
  })
  it('keeps uploads and dashboard context in the home department', () => {
    for (const Page of [UploadSopPage, DashboardPage]) {
      const html = render(<Page />)
      expect(html).toContain('Home Department')
      expect(html).not.toContain('Foreign Directory')
    }
  })
  it('labels the selector as directory browsing and read-only for a foreign department', () => {
    const html = render(<DepartmentSwitcher content={appShellEn.departmentSwitcher} variant="topbar" />)
    expect(html).toContain('SOP Directory')
    expect(html).toContain('Foreign Directory')
    expect(html).toContain('(Read-only)')
  })
  it('keeps the top bar switcher\'s keyboard focus ring tight, so it never covers the name above', () => {
    const html = render(<DepartmentSwitcher content={appShellEn.departmentSwitcher} variant="topbar" />)
    expect(html.match(/<button[^>]*aria-haspopup="menu"[^>]*>/)![0]).toContain('focus-visible:outline-offset-0')
  })
  it('never cuts the department name in the top bar, keeping the chevron', () => {
    const html = render(<DepartmentSwitcher content={appShellEn.departmentSwitcher} variant="topbar" />)
    expect(html).not.toContain('truncate')
    expect(html).toContain('break-words')
    expect(html.match(/<button[^>]*aria-haspopup="menu"[^>]*>.*?<\/button>/)![0]).toContain('lucide-chevron-down')
  })
  it('lists their department\'s published SOPs plus those they worked on, whatever the selected directory or access requests', () => {
    fixture.sops = [...fixture.sops, sop('home-published', 'home', 'published'), { ...sop('home-reviewed', 'home', 'published'), reviewers: [{ userId: 'visitor', decision: 'completed' }] }]
    const html = render(<SopsPage />)
    expect(html).toContain('foreign-reviewed')
    // Every published SOP of their own department, whether or not they worked on it; each once.
    expect(html).toContain('home-published')
    expect(html.match(/>home-reviewed</g)).toHaveLength(1)
    // Published but not theirs: not listed, even with an approved request for that directory.
    expect(html).not.toContain('foreign-published')
    // Theirs but not published: not listed.
    expect(html).not.toContain('foreign-private')
    expect(html).not.toContain('foreign-owned')
    expect(html).not.toContain('home-owned')
    for (const status of ['pending', 'rejected'] as const) {
      fixture.requests = [grant(status)]
      expect(render(<SopsPage />)).toContain('foreign-reviewed')
    }
  })
  it('has Search | Filter | Sort By like the admin directory, and Clear Filters for a search or a filter', () => {
    const html = render(<SopsPage />)
    expect(html).toContain('>Filter</label>')
    expect(html.indexOf('Search SOPs')).toBeLessThan(html.indexOf('>Filter</label>'))
    expect(html.indexOf('>Filter</label>')).toBeLessThan(html.indexOf('Sort By'))
    expect(html).not.toContain('>Clear Filters<')
    expect(render(<SopsPage />, '/test?q=nothing-matches')).toContain('>Clear Filters<')
    expect(render(<SopsPage />, '/test?dept=other')).toContain('>Clear Filters<')
    // Under the toolbar, on the right.
    expect(render(<SopsPage />, '/test?q=x')).toMatch(/<div class="mt-3 flex justify-end"><button[^>]*>Clear Filters<\/button><\/div><\/div>/)
  })

  it('offers the divisions and departments of the SOPs in their directory, and filters by them', () => {
    fixture.sops = [...fixture.sops, sop('home-published', 'home', 'published')]
    const html = render(<SopsPage />)
    expect(html).toContain('Foreign Directory')
    expect(html).toContain('Home Division')
    const departmentOnly = render(<SopsPage />, '/test?dept=home')
    expect(departmentOnly).toContain('home-published')
    expect(departmentOnly).not.toContain('foreign-reviewed')
    expect(departmentOnly).toContain('>1 SOP<')
    // Home Department has no SOP in their directory now: still offered (its published SOPs belong here),
    // and choosing it says no SOPs match.
    fixture.sops = [{ ...sop('foreign-reviewed', 'other', 'published'), reviewers: [{ userId: 'visitor', decision: 'completed' }] }]
    expect(render(<SopsPage />)).toContain('Home Division')
    expect(render(<SopsPage />, '/test?dept=home')).toContain('>0 SOPs<')
  })

  it('shows the empty state directly on the page background: icon and text centered, no box', () => {
    fixture.sops = []
    const html = render(<SopsPage />)
    const empty = html.match(/<div class="([^"]*)"><span aria-hidden="true" class="inline-flex size-12[^"]*">/)!
    expect(empty[1]).toBe('flex flex-col items-center px-6 py-14 text-center')
    expect(empty[1]).not.toMatch(/border|bg-white|rounded/)
    expect(html).toContain('No published SOPs yet.')
  })
  it('offers Sort By next to the search, Newest to Oldest by default, and stacks on small screens', () => {
    fixture.sops = [{ ...sop('older-sop', 'other', 'published', 'visitor'), lastUpdated: '2026-01-01' }, { ...sop('newer-sop', 'other', 'published', 'visitor'), lastUpdated: '2026-10-01' }]
    const html = render(<SopsPage />)
    for (const text of ['Sort By', 'Newest to Oldest (default)', 'Oldest to Newest']) expect(html).toContain(text)
    expect(html.indexOf('Search SOPs')).toBeLessThan(html.indexOf('Sort By'))
    expect(html).not.toContain('Document Type')
    expect(html).toMatch(/<option value="newest"[^>]* selected="">Newest to Oldest \(default\)<\/option>/)
    // The row of every list page (Search | Sort here), on the page background.
    expect(html).toContain('<div role="search" aria-label="Search and filter SOPs" class="mt-6"><div class="relative grid gap-4 lg:grid-cols-[minmax(0,2fr)_minmax(0,1fr)_minmax(0,1fr)] lg:items-end">')
    expect(html.indexOf('newer-sop')).toBeLessThan(html.indexOf('older-sop'))
  })
})

describe('published directory access remains separate from internal views', () => {
  it('permits the published description and download of an SOP they worked on, with no author or review controls', () => {
    const html = render(<SopDetailPage />, '/foreign-reviewed')
    expect(html).toContain('Confidential multiline description')
    // The file is offered: its named Download and the Word preview (the link itself is never rendered).
    expect(html).toContain('>Download Document</button>')
    expect(html).toContain('aria-label="foreign-reviewed (Word document preview)"')
    for (const label of [
      internalReviewEn.actions.accept, internalReviewEn.actions.decline,
      internalReviewEn.actions.complete, internalReviewEn.actions.returnToAuthor,
      reviewsEn.page.actions.approve, reviewsEn.page.actions.publish,
      sopWorkflowEn.actions.submit, sopWorkflowEn.history.upload,
      sopWorkflowEn.people.addAuthor, approvalEn.action,
    ]) expect(html).not.toContain(`>${label}</button>`)
  })
  it.each(['pending', 'rejected', 'cancelled'] as const)('does not expose document content for a %s request', (status) => {
    fixture.requests = [grant(status)]
    const html = render(<SopDetailPage />, '/foreign-published')
    expect(html).not.toContain('Confidential multiline description')
    expect(html).not.toContain('/files/foreign-published.docx')
    expect(html).not.toContain('>Download Document</button>')
    expect(html).not.toContain('(Word document preview)')
  })
  it('does not open an unpublished directory document or unassigned workflow/review page', () => {
    for (const Page of [SopDetailPage, SopWorkflowPage, ReviewPage]) {
      const html = render(<Page />, '/foreign-private')
      expect(html).not.toContain('Confidential multiline description')
      expect(html).not.toContain('/files/foreign-private.docx')
    expect(html).not.toContain('>Download Document</button>')
    expect(html).not.toContain('(Word document preview)')
    }
  })
  it('keeps home-role navigation permissions unchanged', () => {
    fixture.user.permissions = []
    expect(render(<MySopsPage />)).not.toContain('home-owned')
    expect(render(<UploadSopPage />)).not.toContain('Upload SOP')
    expect(render(<SopDetailPage />, '/foreign-reviewed')).toContain('>Download Document</button>')
  })

  it('shows the no-access panel, without Request Access, for a published SOP they didn\'t work on (a direct link)', () => {
    const html = render(<SopDetailPage />, '/foreign-published')
    expect(html).toContain("You don&#x27;t have access to this SOP")
    expect(html).toContain('You can open the published SOPs of your department, plus the ones you authored, co-authored, were asked to review or approved.')
    expect(html).not.toContain('Confidential multiline description')
    expect(html).not.toContain('/files/foreign-published.docx')
    expect(html).not.toContain('>Download Document</button>')
    expect(html).not.toContain('(Word document preview)')
    expect(html).not.toContain('Request Access')
    expect(html).not.toContain('/requests/new')
  })
})

describe('the SOP Directory texts for everyone but the System Admin', () => {
  it('names their department in the description', () => {
    expect(render(<SopsPage />)).toContain('Published SOPs from Home Department, plus the ones you authored, co-authored, were asked to review or approved.')
  })

  it('says "No published SOPs yet." when there are none', () => {
    fixture.sops = []
    expect(render(<SopsPage />)).toContain('No published SOPs yet.')
  })

  const note = 'Recently Published shows SOPs published in the last 3 months.'
  const empty = 'No SOPs published in the last 3 months.'

  it('explains Recently Published under the tabs on that tab, with the info icon, when it lists SOPs', () => {
    fixture.sops = [{ ...sop('home-published', 'home', 'published'), lastUpdated: todayIsoDate() }]
    const html = render(<SopsPage />, '/test?tab=recent')
    expect(html).toMatch(new RegExp(`<p class="mt-3 flex items-center gap-1.5 text-sm text-text-gray"><svg[^>]*lucide-info[^>]*>.*?</svg>${note}</p>`))
    expect(html.indexOf('role="tablist"')).toBeLessThan(html.indexOf(note))
    expect(html.indexOf(note)).toBeLessThan(html.indexOf('role="tabpanel"'))
    expect(html).toContain('home-published')
    expect(html).not.toContain(empty)
  })

  it('shows only the empty message on Recently Published when nothing was published in the last 3 months', () => {
    fixture.sops = [{ ...sop('home-published', 'home', 'published'), lastUpdated: '2020-01-01' }]
    const html = render(<SopsPage />, '/test?tab=recent')
    expect(html).toContain(empty)
    expect(html).not.toContain(note)
  })

  it('never shows the note on All SOPs, with or without SOPs', () => {
    fixture.sops = [{ ...sop('home-published', 'home', 'published'), lastUpdated: todayIsoDate() }]
    expect(render(<SopsPage />)).toContain('home-published')
    expect(render(<SopsPage />)).not.toContain(note)
    fixture.sops = []
    expect(render(<SopsPage />)).not.toContain(note)
  })

  it('shows the short result count in the tabs row, next to the view toggle, announced, with no line under the search', () => {
    const html = render(<SopsPage />)
    const count = html.match(/<p role="status" aria-live="polite" aria-atomic="true" class="text-sm text-text-gray">([^<]+)<\/p>/)!
    expect(count[1]).toBe('1 SOP')
    expect(html.indexOf('role="tablist"')).toBeLessThan(html.indexOf(count[0]))
    expect(html.indexOf(count[0])).toBeLessThan(html.indexOf('aria-label="View"'))
    expect(html).not.toContain('SOPs found')
    expect(html).not.toContain('SOP found')
  })
})

describe('the SOP detail page for their department', () => {
  it('opens a published SOP of their own department they didn\'t work on', () => {
    fixture.sops = [sop('home-published', 'home', 'published')]
    const html = render(<SopDetailPage />, '/home-published')
    expect(html).not.toContain("You don&#x27;t have access to this SOP")
    expect(html).toContain('Confidential multiline description')
  })

  it('still refuses one of their department that isn\'t published', () => {
    fixture.sops = [sop('home-draft', 'home', 'draft')]
    expect(render(<SopDetailPage />, '/home-draft')).not.toContain('Confidential multiline description')
  })
})

describe('the SOP Directory Filter for an employee', () => {
  // The Division and Department chips, in order (Division chips first, then each division's Department chips).
  const chips = (html: string) => [...html.matchAll(/aria-pressed="false"[^>]*><span class="min-w-0 break-words">([^<]+)<\/span>/g)].map((match) => match[1])

  it('offers only the departments they can see SOPs from, and those departments\' divisions', () => {
    fixture.sops = [sop('home-published', 'home', 'published'), sop('foreign-published', 'other', 'published')]
    const html = render(<SopsPage />)
    expect(html).toContain('>home-published<')
    expect(html).not.toContain('>foreign-published<')
    expect(chips(html)).toEqual(['Home Division', 'Home Department'])
    expect(html).not.toContain('Foreign Division')
    expect(html).not.toContain('Foreign Directory<')
  })

  it('adds another department once they can see one of its SOPs (here: one they reviewed)', () => {
    fixture.sops = [sop('home-published', 'home', 'published'), { ...sop('foreign-reviewed', 'other', 'published'), reviewers: [{ userId: 'visitor', decision: 'completed' }] }]
    expect(chips(render(<SopsPage />))).toEqual(['Foreign Division', 'Home Division', 'Foreign Directory', 'Home Department'])
  })

  it('shows the Filter while they can see no SOP, offering their home division and department', () => {
    fixture.sops = [sop('foreign-published', 'other', 'published')]
    const html = render(<SopsPage />)
    expect(html).toContain('>Filter</label>')
    expect(html.indexOf('Search SOPs')).toBeLessThan(html.indexOf('>Filter</label>'))
    expect(html.indexOf('>Filter</label>')).toBeLessThan(html.indexOf('Sort By'))
    expect(html).not.toContain('lg:col-start-3')
    expect(chips(html)).toEqual(['Home Division', 'Home Department'])
  })

  it('says no SOPs match, with Clear Filters, when a filter is chosen on an empty directory', () => {
    fixture.sops = []
    const html = render(<SopsPage />, '/test?division=home-division')
    expect(html).toContain('>0 SOPs<')
    expect(html).not.toContain('No published SOPs yet.')
    expect(html).toContain('>Clear Filters<')
  })

  it('ignores a division from an old link that is no longer offered, instead of showing an empty list', () => {
    fixture.sops = [sop('home-published', 'home', 'published'), sop('foreign-published', 'other', 'published')]
    const html = render(<SopsPage />, '/test?division=foreign-division')
    expect(html).not.toMatch(/aria-pressed="true"[^>]*>(?:<svg.*?<\/svg>)?<span class="min-w-0 break-words">/)
    expect(html).toContain('>home-published<')
    expect(html).toContain('>1 SOP<')
  })
})

describe('the department switcher on the SOP Directory', () => {
  // The SOP Directory doesn't depend on the active department (lib/sopAccess.ts), so it offers no switching there.
  it.each(['topbar', 'drawer'] as const)('%s: shows the home department as plain text on /sops, with no menu', (variant) => {
    const html = render(<DepartmentSwitcher content={appShellEn.departmentSwitcher} variant={variant} />, '/sops')
    expect(html).not.toContain('aria-haspopup="menu"')
    expect(html).not.toContain('<button')
    expect(html).toContain('Home Department')
    // Not the active (foreign) directory, and nothing read-only about it.
    expect(html).not.toContain('Foreign Directory')
    expect(html).not.toContain('(Read-only)')
  })

  it.each(['topbar', 'drawer'] as const)('%s: does the same on an SOP opened from it (/sops/:id)', (variant) => {
    const html = renderToStaticMarkup(<MemoryRouter initialEntries={['/sops/foreign-reviewed']}>
      <DepartmentSwitcher content={appShellEn.departmentSwitcher} variant={variant} /></MemoryRouter>)
    expect(html).not.toContain('aria-haspopup="menu"')
    expect(html).toContain('Home Department')
    expect(html).not.toContain('Foreign Directory')
  })

  it('stays a menu on the other pages, including /my-sops/:id (not under /sops)', () => {
    for (const url of ['/my-sops', '/reviews', '/dashboard', '/sopsx']) {
      expect(render(<DepartmentSwitcher content={appShellEn.departmentSwitcher} variant="topbar" />, url), url).toContain('aria-haspopup="menu"')
    }
    const workflow = renderToStaticMarkup(<MemoryRouter initialEntries={['/my-sops/home-owned']}>
      <DepartmentSwitcher content={appShellEn.departmentSwitcher} variant="topbar" /></MemoryRouter>)
    expect(workflow).toContain('aria-haspopup="menu"')
  })
})
