import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { renderToStaticMarkup } from 'react-dom/server'
import { MemoryRouter } from 'react-router-dom'
import type { Sop, User } from '../data/mock/types'
import { mySopsEn } from '../content/mySops.en'
import { AuthoredSopList } from '../components/mySops/AuthoredSopList'
import { AuthoredSopGrid } from '../components/mySops/AuthoredSopGrid'
import { MySopsPage } from './MySopsPage'

const fixture = vi.hoisted(() => ({
  user: { id: 'me', name: 'Main Author', initials: 'MA', email: 'me@example.test', departmentId: 'home', permissions: ['author'] } as User,
  sops: [] as Sop[],
}))
vi.mock('../state/sessionContext', () => ({ useCurrentUser: () => fixture.user }))
vi.mock('../state/activeDepartmentContext', () => ({ useActiveDepartment: () => ({ homeDepartment: { id: 'home', name: 'Home department' }, activeDepartment: { id: 'foreign', name: 'Foreign directory' } }) }))
vi.mock('../state/sopsContext', () => ({ useSops: () => ({ sops: fixture.sops, deleteSop: vi.fn() }) }))
vi.mock('../state/guidelinesContext', () => ({ useGuidelines: () => ({ current: { version: '4.0' } }) }))
vi.mock('../state/departmentsContext', () => ({ useDepartments: () => ({ departments: [{ id: 'home', name: 'Home department', requiresComplianceCheck: true }] }) }))

function sop(id: string, authorId: string, coAuthorIds: string[] = [], departmentId = 'home'): Sop {
  return { id, code: `SOP-HIDDEN-${id}`, title: `${id} procedure`, authorId, coAuthorIds, departmentId, status: 'draft', version: '2', lastUpdated: '2026-10-29', fileName: 'procedure.pdf', fileType: 'pdf', versions: [], reviewers: [], approvers: [], timeline: [], comments: [], complianceChecks: [] }
}
function renderPage() {
  return renderToStaticMarkup(<MemoryRouter><MySopsPage /></MemoryRouter>)
}
/** My SOPs at a URL with its search and filters (?q=, &role=). */
function page(search: string) {
  return renderToStaticMarkup(<MemoryRouter initialEntries={[`/my-sops${search}`]}><MySopsPage /></MemoryRouter>)
}
beforeEach(() => {
  fixture.user.permissions = ['author']
  fixture.sops = [sop('Owned', 'me'), sop('Coauthored', 'other', ['me']), sop('Foreign', 'me', [], 'foreign'), sop('Unowned', 'other')]
})
afterEach(() => vi.unstubAllGlobals())

describe('My SOPs presentation and permissions', () => {
  it("offers Delete on the main author's SOPs in the tab, not on co-authored ones, with no dialog open", () => {
    const html = renderPage()
    expect(html).toContain('aria-label="Delete Owned procedure"')
    expect(html).not.toContain('aria-label="Delete Coauthored procedure"')
    expect(html).not.toContain('<dialog')
  })

  it('renders one view toggle, search, combined filter controls and the three categories', () => {
    const html = renderPage()
    expect(html.match(/aria-label="My SOPs view"/g)).toHaveLength(1)
    for (const text of ['Search SOPs', '>Sort<', 'My Permission', 'New SOPs', 'In Progress', 'Completed']) expect(html).toContain(text)
    expect(html).not.toContain('My Role')
    expect(html).not.toContain('Sort By')
    // Search | My Permission | Sort, the row of every list page, on the page background.
    expect(html).toContain('<div role="search" aria-label="Search and filter My SOPs" class="mt-6"><div class="relative grid gap-4 lg:grid-cols-[minmax(0,2fr)_minmax(0,1fr)_minmax(0,1fr)] lg:items-end">')
    expect(html.indexOf('>My Permission<')).toBeLessThan(html.indexOf('>Sort<'))
    for (const text of ['SOP Name', 'Last updated', 'type="date"']) expect(html).not.toContain(text)
    expect(html).toContain('role="tabpanel"')
    expect(html).toContain('aria-labelledby="my-sops-tab-new"')
  })

  it('searches with the plain search field of the Release 1 list pages, not a dropdown', () => {
    const input = renderPage().match(/<input[^>]*name="mySopSearch"[^>]*>/)![0]
    expect(input).toContain('type="search"')
    expect(input).toContain('placeholder="Search by SOP title"')
    expect(input).not.toContain('role="combobox"')
    expect(renderPage()).not.toContain('role="listbox"')
  })

  it('shows only the SOPs whose title matches, in the current tab, together with the permission filter', () => {
    fixture.sops = [...fixture.sops, { ...sop('Owned review', 'me'), status: 'in-review' }]
    const searched = page('?q=  OWNED ')
    expect(searched).toContain('Owned procedure')
    expect(searched).not.toContain('Coauthored procedure')
    // The In Progress tab's SOP isn't in New SOPs.
    expect(searched).not.toContain('Owned review procedure')
    // The hidden SOP code is never searched.
    expect(page('?q=SOP-HIDDEN')).toContain('>No SOPs match your search.<')
    expect(page('?q=procedure&role=coauthor')).toContain('Coauthored procedure')
    expect(page('?q=procedure&role=coauthor')).not.toContain('Owned procedure')
  })

  it('says "No SOPs match your search." for a search alone, and the search-and-filters message with the permission filter', () => {
    expect(page('?q=zzz')).toContain('>No SOPs match your search.<')
    expect(page('?q=zzz&role=main')).toContain('>No SOPs match your search and filters in this category.<')
  })

  it('sorts Newest to Oldest by default', () => {
    const sort = renderPage().match(/<select[^>]*name="mySopSort"[^>]*>.*?<\/select>/)![0]
    expect(sort.match(/>([^<]+)<\/option>/g)).toEqual(['>Newest to Oldest (default)</option>', '>Oldest to Newest</option>', '>A to Z</option>', '>Z to A</option>'])
    expect(sort).toMatch(/<option[^>]*selected=""[^>]*>Newest to Oldest \(default\)/)
  })

  it('defaults to cards and honors its own remembered List view without using the directory preference', () => {
    const getItem = vi.fn((key: string) => key === 'hawkim.my-sops.view' ? 'list' : 'grid')
    vi.stubGlobal('localStorage', { getItem })
    const html = renderPage()
    expect(getItem).toHaveBeenCalledWith('hawkim.my-sops.view')
    expect(html).toMatch(/aria-pressed="true" aria-label="List view"/)
    expect(html).not.toContain('<article')
    vi.stubGlobal('localStorage', { getItem: () => 'unsupported' })
    expect(renderPage()).toContain('<article')
  })

  it('falls back to cards if browser storage is blocked', () => {
    vi.stubGlobal('localStorage', { getItem: () => { throw new Error('blocked') } })
    expect(renderPage()).toContain('<article')
  })

  it.each([AuthoredSopList, AuthoredSopGrid])('shows both ownership badges, statuses, version and dates without serial numbers', (Component) => {
    const html = renderToStaticMarkup(<MemoryRouter><Component sops={fixture.sops.slice(0, 2)} content={mySopsEn} userId="me" /></MemoryRouter>)
    for (const text of ['Main Author', 'Co-Author', 'Owned procedure', 'Coauthored procedure', 'Draft', 'v2', 'Oct 29, 2026']) expect(html).toContain(text)
    expect(html).toContain('aria-label="Owned procedure (Main Author)"')
    expect(html).toContain('aria-label="Coauthored procedure (Co-Author)"')
    expect(html).not.toContain('SOP-HIDDEN')
  })

  it('continues to exclude foreign-department and unowned SOPs regardless of directory selection', () => {
    const html = renderPage()
    expect(html).toContain('Owned procedure')
    expect(html).toContain('Coauthored procedure')
    expect(html).not.toContain('Foreign procedure')
    expect(html).not.toContain('Unowned procedure')
    expect(html).not.toContain('SOP-HIDDEN')
    fixture.user.permissions = []
    expect(renderPage()).not.toContain('Owned procedure')
  })
})
