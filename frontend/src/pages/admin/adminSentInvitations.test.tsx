import { beforeEach, describe, expect, it, vi } from 'vitest'
import { renderToStaticMarkup } from 'react-dom/server'
import { MemoryRouter } from 'react-router-dom'
import type { User } from '../../data/mock/types'
import type { LoadStatus } from '../../state/useLoadAfterSignIn'
import type { StaffInvitation } from '../../services/invitations'
import { AdminAdminsPage } from './AdminAdminsPage'

/* Admins → Sent Invitations, on the real page with fixture people and invitations. */

const DAY = 24 * 60 * 60 * 1000
const SUPER = 'amal'
const fixture = vi.hoisted(() => ({
  viewer: 'amal',
  users: [] as User[],
  superAdmin: { status: 'ready' as LoadStatus, superAdminId: 'amal' as string | null },
  invitations: { status: 'ready' as 'loading' | 'ready' | 'failed', invitations: [] as StaffInvitation[] },
}))
vi.mock('../../hooks/useDocumentTitle', () => ({ useDocumentTitle: () => {} }))
vi.mock('../../hooks/useStaffInvitations', () => ({
  useAdminInvitations: () => ({ ...fixture.invitations, reload: vi.fn(), resend: vi.fn(), cancel: vi.fn() }),
}))
vi.mock('../../state/usersContext', () => ({
  useUsers: () => ({ status: 'ready', users: fixture.users, activeUsers: fixture.users.filter((user) => !user.deletedAt), markInvitationCancelled: vi.fn() }),
}))
vi.mock('../../state/sessionContext', () => ({ useCurrentUser: () => fixture.users.find((user) => user.id === fixture.viewer) }))
vi.mock('../../hooks/useSuperAdmin', () => ({ useSuperAdmin: () => ({ ...fixture.superAdmin, reload: vi.fn(), set: vi.fn() }) }))

const admin = (id: string, name: string, extra: Partial<User> = {}): User =>
  ({ id, name, email: `${id}@example.test`, phone: '+966512345678', initials: name.slice(0, 2).toUpperCase(), departmentId: '', permissions: ['admin'], ...extra })
const sentAgo = (userId: string, ms: number, cancelled = false): StaffInvitation => {
  const sent = Date.now() - ms
  return { userId, sentAt: new Date(sent).toISOString(), expiresAt: new Date(sent + DAY).toISOString(), expired: ms >= DAY, cancelled }
}

beforeEach(() => {
  fixture.viewer = SUPER
  fixture.superAdmin = { status: 'ready', superAdminId: SUPER }
  fixture.users = [
    admin(SUPER, 'Amal Fahad'),
    admin('nouf', 'Nouf Saleh'),
    admin('rana', 'Rana Invited'),
    admin('omar', 'Omar Expired'),
    admin('zaid', 'Zaid Cancelled'),
    admin('huda', 'Huda Deleted', { deletedAt: '2026-11-10T09:00:00Z' }),
    { id: 'sara', name: 'Sara Staff', email: 'sara@example.test', initials: 'SS', departmentId: 'qa', position: 'Officer', permissions: ['author'] },
  ]
  fixture.invitations = {
    status: 'ready',
    invitations: [sentAgo('rana', 2 * 60 * 60 * 1000), sentAgo('omar', 30 * 60 * 60 * 1000), sentAgo('zaid', 60 * 60 * 1000, true)],
  }
})

const render = (search = '') => renderToStaticMarkup(<MemoryRouter initialEntries={[`/admin/admins${search}`]}><AdminAdminsPage /></MemoryRouter>)
const table = (html: string) => html.slice(html.indexOf('<table'), html.indexOf('</table>'))
const rows = (html: string) => table(html).split('<tr>').slice(2)
const names = (html: string) => [...table(html).matchAll(/<th scope="row"[^>]*><span[^>]*>(?:<span[^>]*>[^<]*<\/span>)?([^<]+)<\/span><\/th>/g)].map((match) => match[1])
const headings = (html: string) => [...table(html).matchAll(/<th scope="col"[^>]*>([^<]+)<\/th>/g)].map((match) => match[1])
const tabs = (html: string) => [...html.matchAll(/<button type="button" role="tab"[^>]*aria-selected="(true|false)"[^>]*>([^<]+)<\/button>/g)]
  .map(([, selected, label]) => ({ label, selected: selected === 'true' }))
/** The row's buttons, in order: their accessible names and whether they are disabled. */
const buttons = (row: string) => [...row.matchAll(/<button type="button"([^>]*)aria-label="([^"]+)"([^>]*)>/g)]
  .map(([, before, label, after]) => ({ label, disabled: `${before}${after}`.includes('aria-disabled="true"') }))
  .filter((button) => !button.label.startsWith('Copy '))

describe("the Admins page's Sent Invitations tab", () => {
  it('is the third tab, after Active Admins and Deactivated Admins', () => {
    expect(tabs(render('?status=invitations'))).toEqual([
      { label: 'Active Admins', selected: false }, { label: 'Deactivated Admins', selected: false }, { label: 'Sent Invitations', selected: true },
    ])
  })

  it('lists the waiting Admin invitations, newest sent first; never staff, cancelled or deleted Admins', () => {
    const html = render('?status=invitations')
    expect(names(html)).toEqual(['Rana Invited', 'Omar Expired'])
    expect(headings(html)).toEqual(['Name', 'Email', 'Invitation Status', 'Sent Date', 'Actions'])
    expect(html).toContain('aria-label="Sent Admin invitations"')
    expect(html).toContain('Invitations expire 24 hours after being sent. Expired invitations can be resent by the Super Admin.')
  })

  it('shows Sent or Expired', () => {
    const [rana, omar] = rows(render('?status=invitations'))
    expect(rana).toContain('>Sent<')
    expect(omar).toContain('>Expired<')
  })

  it('keeps invited and cancelled Admins off Active Admins', () => {
    expect(names(render())).toEqual(['Amal Fahad', 'Nouf Saleh'])
  })

  it('lists everyone on Active Admins when the invitations could not be read, as before', () => {
    fixture.invitations = { status: 'failed', invitations: [] }
    expect(names(render())).toEqual(['Amal Fahad', 'Nouf Saleh', 'Omar Expired', 'Rana Invited', 'Zaid Cancelled'])
    expect(render('?status=invitations')).toContain('Invitations couldn’t be loaded. Refresh the page to try again.')
  })

  it('gives the Super Admin Preview, Resend (only once expired) and Cancel', () => {
    const [rana, omar] = rows(render('?status=invitations'))
    expect(buttons(rana)).toEqual([
      { label: 'Preview Rana Invited', disabled: false },
      { label: 'Resend invitation to Rana Invited', disabled: true },
      { label: 'Cancel invitation for Rana Invited', disabled: false },
    ])
    expect(buttons(omar).map((button) => button.disabled)).toEqual([false, false, false])
  })

  it('gives a regular Admin Preview only', () => {
    fixture.viewer = 'nouf'
    for (const row of rows(render('?status=invitations'))) {
      expect(buttons(row).map((button) => button.label)).toEqual([expect.stringMatching(/^Preview /)])
    }
  })

  it('never offers Cancel on the Super Admin’s own invitation', () => {
    fixture.invitations.invitations.push(sentAgo(SUPER, 30 * 60 * 60 * 1000))
    const row = rows(render('?status=invitations')).find((item) => item.includes('>Amal Fahad<'))!
    expect(buttons(row).map((button) => button.label)).toEqual(['Preview Amal Fahad', 'Resend invitation to Amal Fahad'])
  })

  it('offers no Resend or Cancel before the Super Admin is known', () => {
    fixture.superAdmin = { status: 'loading', superAdminId: null }
    expect(render('?status=invitations')).not.toMatch(/aria-label="(Resend|Cancel) invitation/)
  })

  it('filters by the invitation status instead of the permission, and sorts the newest sent first by default', () => {
    const html = render('?status=invitations')
    expect([...html.matchAll(/<legend[^>]*>([^<]+)<\/legend>/g)].map((match) => match[1])).toEqual(['Invitation status'])
    expect(html).toContain('>Newest sent first (default)</option>')
    expect(html).not.toContain('>Newest first</option>')
    expect(names(render('?status=invitations&invitation=expired'))).toEqual(['Omar Expired'])
    expect(names(render('?status=invitations&sort=name-asc'))).toEqual(['Omar Expired', 'Rana Invited'])
    // An old link's ?sort=newest is the default here.
    expect(names(render('?status=invitations&sort=newest'))).toEqual(['Rana Invited', 'Omar Expired'])
  })

  it('says so when there are none', () => {
    fixture.invitations = { status: 'ready', invitations: [] }
    expect(render('?status=invitations')).toContain('No sent Admin invitations found.')
  })
})
