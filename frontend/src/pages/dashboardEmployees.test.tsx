import { describe, expect, it, vi } from 'vitest'
import { renderToStaticMarkup } from 'react-dom/server'
import { MemoryRouter } from 'react-router-dom'
import { dashboardEn } from '../content/app.en'
import type { Department, User } from '../data/mock/types'
import { DashboardPage } from './DashboardPage'

const fixture = vi.hoisted(() => ({
  user: { id: 'visitor', name: 'Visitor Test', initials: 'VT', email: 'v@example.test', departmentId: 'home', permissions: [] } as User,
  home: { id: 'home', name: 'Home Department', initials: 'HM', description: '' } as Department,
  users: [] as User[],
}))
vi.mock('../state/sessionContext', () => ({ useCurrentUser: () => fixture.user }))
vi.mock('../state/activeDepartmentContext', () => ({ useActiveDepartment: () => ({
  activeDepartment: fixture.home, homeDepartment: fixture.home, directoryDepartments: [fixture.home], setActiveDepartment: vi.fn(),
}) }))
vi.mock('../state/requestsContext', () => ({ useMyRequests: () => [] }))
vi.mock('../state/sopsContext', () => ({ useSops: () => ({ sops: [] }) }))
vi.mock('../state/usersContext', () => ({ useUsers: () => ({ users: fixture.users }) }))

const person = (id: string, extra: Partial<User> = {}): User =>
  ({ id, name: id, initials: 'XX', email: `${id}@example.test`, departmentId: 'home', permissions: ['author'], ...extra }) as User

/** The number on the Employees card. */
function employeesCount(users: User[]): number {
  fixture.users = users
  const html = renderToStaticMarkup(<MemoryRouter><DashboardPage /></MemoryRouter>)
  const card = html.split('<li').find((chunk) => chunk.includes(`>${dashboardEn.stats.employees.label}<`))!
  return Number(/\d+/.exec(card.replace(/<[^>]*>/g, ' '))![0])
}

describe('the Dashboard Employees count', () => {
  it('counts only members who have activated their account, as the Organizational Structure page', () => {
    expect(employeesCount([
      fixture.user, // no invitation record: counts as activated
      person('activated'),
      person('pending', { invitation: 'pending' }), // sent or expired, not activated
      person('cancelled', { invitation: 'cancelled' }),
      person('gone', { deletedAt: '2026-12-01T00:00:00Z' }),
      person('admin', { permissions: ['admin'] }),
      person('elsewhere', { departmentId: 'quality' }),
    ])).toBe(2)
  })

  it('counts someone once they activate', () => {
    expect(employeesCount([fixture.user, person('reem', { invitation: 'pending' })])).toBe(1)
    expect(employeesCount([fixture.user, person('reem')])).toBe(2)
  })
})
