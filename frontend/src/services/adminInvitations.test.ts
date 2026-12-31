import { FunctionsHttpError } from '@supabase/supabase-js'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { adminSortMenu, adminTabSort, administratorsWithStatus, canCancelAdminInvitation, canManageAdminInvitations } from '../lib/adminAccess'
import { adminInvitationRows, filterAdminInvitations, invitationRows } from '../lib/staffInvitations'
import type { User } from '../data/mock/types'
import { cancelInvitation, fetchAdminInvitations, type StaffInvitation } from './invitations'
import { addUserAccount, AddUserError } from './people'

/* Admins → Sent Invitations (20261230130000): reading them, Cancel's refusals, and who is on which tab. */

const rpc = vi.hoisted(() => vi.fn())
const invoke = vi.hoisted(() => vi.fn())
vi.mock('./supabase', () => ({ supabase: () => ({ rpc, functions: { invoke } }) }))
beforeEach(() => vi.clearAllMocks())

const httpError = (status: number, body: unknown) => ({ data: null, error: new FunctionsHttpError(new Response(JSON.stringify(body), { status })) })
const row = { user_id: 'u-1', sent_at: '2026-11-16T08:00:00+00:00', expires_at: '2026-11-17T08:00:00+00:00', expired: false, cancelled: false }

describe('Admin invitations from the database', () => {
  it('reads get_admin_invitations, keeping only well-formed rows', async () => {
    rpc.mockResolvedValue({ data: [row, { ...row, user_id: 'u-2', cancelled: 'no' }], error: null })
    expect(await fetchAdminInvitations()).toEqual([{ userId: 'u-1', sentAt: row.sent_at, expiresAt: row.expires_at, expired: false, cancelled: false }])
    expect(rpc).toHaveBeenCalledWith('get_admin_invitations')
  })

  it("throws when they can't be read (e.g. the database is older)", async () => {
    rpc.mockResolvedValue({ data: null, error: { code: 'PGRST202' } })
    await expect(fetchAdminInvitations()).rejects.toThrow()
  })
})

describe("Cancel on an Admin's invitation", () => {
  it.each([
    ['super-admin-required', 403],
    ['super-admin-protected', 409],
  ] as const)('reports %s', async (code, status) => {
    invoke.mockResolvedValue(httpError(status, { errorCode: code }))
    expect(await cancelInvitation('u-1')).toEqual({ ok: false, reason: code })
  })
})

describe('Add Admin with the email of an Admin whose invitation was cancelled', () => {
  it('says that only the Super Admin can invite them again (not that the session expired)', async () => {
    invoke.mockResolvedValue(httpError(403, { errorCode: 'super-admin-required' }))
    const details = { name: 'X', email: 'x@example.test', phone: '+966512345678', position: null, departmentId: null, permissions: ['admin' as const] }
    await expect(addUserAccount(details)).rejects.toMatchObject({ reason: 'super-admin-required' })
    invoke.mockResolvedValue(httpError(403, { errorCode: 'forbidden' }))
    const error = await addUserAccount(details).catch((caught: unknown) => caught)
    expect(error).toBeInstanceOf(AddUserError)
    expect((error as AddUserError).reason).toBe('forbidden')
  })
})

const person = (id: string, extra: Partial<User> = {}): User =>
  ({ id, name: `Person ${id}`, email: `${id}@example.test`, initials: 'PP', departmentId: '', permissions: ['admin'], ...extra })
const invitation = (userId: string, sentAt: string, extra: Partial<StaffInvitation> = {}): StaffInvitation =>
  ({ userId, sentAt, expiresAt: new Date(Date.parse(sentAt) + 86_400_000).toISOString(), expired: false, cancelled: false, ...extra })

describe('who is on which Admins tab', () => {
  const users = [person('chief'), person('waiting'), person('gone', { deletedAt: '2026-11-01T00:00:00Z' }), person('staff', { permissions: ['author'] })]
  const invitations = [invitation('waiting', '2026-11-16T08:00:00Z'), invitation('staff', '2026-11-16T09:00:00Z')]

  it('keeps invited Admins off Active Admins, and lists the waiting ones (Admins only) on Sent Invitations', () => {
    const invited = new Set(invitations.map((item) => item.userId))
    expect(administratorsWithStatus(users, 'active', invited).map((user) => user.id)).toEqual(['chief'])
    expect(administratorsWithStatus(users, 'deactivated', invited).map((user) => user.id)).toEqual(['gone'])
    expect(adminInvitationRows(users, invitations).map((item) => item.user.id)).toEqual(['waiting'])
    // The Staff page's rows are unchanged: staff only.
    expect(invitationRows(users, invitations).map((item) => item.user.id)).toEqual(['staff'])
  })

  it('leaves cancelled and deleted Admins off Sent Invitations', () => {
    expect(adminInvitationRows(users, [invitation('waiting', '2026-11-16T08:00:00Z', { cancelled: true }), invitation('gone', '2026-11-16T08:00:00Z')])).toEqual([])
  })

  it('searches, filters by status and sorts the newest sent first, or by name', () => {
    const rows = adminInvitationRows([person('a', { name: 'Zaid' }), person('b', { name: 'Amal' })],
      [invitation('a', '2026-11-16T08:00:00Z'), invitation('b', '2026-11-16T10:00:00Z', { expired: true })])
    const now = Date.parse('2026-11-16T12:00:00Z')
    expect(filterAdminInvitations(rows, { query: '', statuses: [] }, now).map((item) => item.user.name)).toEqual(['Amal', 'Zaid'])
    expect(filterAdminInvitations(rows, { query: '', statuses: [], sort: 'name-desc' }, now).map((item) => item.user.name)).toEqual(['Zaid', 'Amal'])
    expect(filterAdminInvitations(rows, { query: '', statuses: ['sent'] }, now).map((item) => item.user.name)).toEqual(['Zaid'])
    expect(filterAdminInvitations(rows, { query: 'B@EXAMPLE', statuses: [] }, now).map((item) => item.user.name)).toEqual(['Amal'])
  })

  it('offers the newest sent first on its own on Sent Invitations, without Newest first', () => {
    expect(adminSortMenu(true)).toEqual([{ value: 'default' }, { value: 'name-asc', group: 'name' }, { value: 'name-desc', group: 'name' }])
    expect(adminSortMenu(false).map((item) => item.value)).toEqual(['default', 'newest', 'name-asc', 'name-desc'])
    expect(adminTabSort('newest', true)).toBe('default')
    expect(adminTabSort('newest', false)).toBe('newest')
  })

  it('lets only the Super Admin resend or cancel, and never cancel their own invitation', () => {
    expect(canManageAdminInvitations('chief', 'chief')).toBe(true)
    expect(canManageAdminInvitations('other', 'chief')).toBe(false)
    expect(canManageAdminInvitations('chief', null)).toBe(false)
    expect(canCancelAdminInvitation('chief', 'waiting', 'chief')).toBe(true)
    expect(canCancelAdminInvitation('chief', 'chief', 'chief')).toBe(false)
    expect(canCancelAdminInvitation('other', 'waiting', 'chief')).toBe(false)
  })
})
