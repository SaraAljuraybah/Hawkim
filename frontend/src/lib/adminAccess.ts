import type { AdminRoleKey } from '../content/types'
import type { User } from '../data/mock/types'
import { isSystemAdmin } from './userAdmin'

/*
 * Who may do what on Manage Organization → Admins. These only decide what the pages show; the
 * database refuses the same things on its own (supabase/migrations/20261111120000_super_admin.sql and
 * 20270101130000_only_super_admin_manages_admins.sql),
 * reading who the Super Admin is at that moment.
 *
 * | Action                        | Super Admin | Admin |
 * | View Admins                   | yes         | yes   |
 * | Add an Admin                  | yes         | no    |
 * | Edit a regular Admin          | yes         | no    |
 * | Edit the Super Admin          | themselves  | no    |
 * | Change an Admin's email       | no          | no    |
 * | Delete a regular Admin        | yes         | no    |
 * | Reactivate a deleted Admin    | yes         | no    |
 * | Make Super Admin (transfer)   | yes         | no    |
 * | Delete the Super Admin        | no          | no    |
 * | View Sent Invitations         | yes         | yes   |
 * | Resend / Cancel an invitation | yes         | no    |
 * | Cancel the Super Admin's      | no          | no    |
 */

/** The administrators: active accounts with the Admin permission. */
export function administrators(activeUsers: User[]): User[] {
  return activeUsers.filter(isSystemAdmin)
}

/**
 * The Admins page's tabs, as on the Staff page: Active Admins (the default), Deactivated Admins (`?status=deactivated`)
 * and Sent Invitations (`?status=invitations`).
 */
export const ADMIN_STATUSES = ['active', 'deactivated', 'invitations'] as const
export type AdminStatus = (typeof ADMIN_STATUSES)[number]

/**
 * The administrators of the Active Admins or Deactivated Admins tab: active ones, or deleted ones. `users` includes
 * deleted accounts. `invited`: Admins whose invitation isn't activated (waiting, or cancelled), never on Active Admins
 * (lib/staffInvitations.ts lists the waiting ones on Sent Invitations).
 */
export function administratorsWithStatus(users: User[], status: Exclude<AdminStatus, 'invitations'>, invited: ReadonlySet<string> = new Set()): User[] {
  return users.filter((user) => isSystemAdmin(user) && (status === 'deactivated' ? !!user.deletedAt : !user.deletedAt && !invited.has(user.id)))
}

/** Resend and Cancel on the Admins page's Sent Invitations: only the Super Admin (as Delete Admin). */
export function canManageAdminInvitations(viewerId: string, superAdminId: string | null): boolean {
  return superAdminId !== null && viewerId === superAdminId
}

/** Cancel on a Sent Invitations row: as Resend, but never the Super Admin's own invitation. */
export function canCancelAdminInvitation(viewerId: string, targetId: string, superAdminId: string | null): boolean {
  return canManageAdminInvitations(viewerId, superAdminId) && targetId !== superAdminId
}

/** Only the Super Admin (a deleted Admin is never the Super Admin). */
export function canReactivateAdmin(viewerId: string, superAdminId: string | null): boolean {
  return superAdminId !== null && viewerId === superAdminId
}

export function adminRole(userId: string, superAdminId: string | null): AdminRoleKey {
  return userId === superAdminId ? 'superAdmin' : 'admin'
}

/** Only the Super Admin (with no Super Admin, nobody). */
export function canAddAdmin(viewerId: string, superAdminId: string | null): boolean {
  return superAdminId !== null && viewerId === superAdminId
}

/**
 * Only the Super Admin edits Admins (name and phone), their own account included; a regular Admin edits none, not even
 * their own (their password: My Profile). No one changes an Admin's email.
 */
export function canEditAdmin(viewerId: string, _targetId: string, superAdminId: string | null): boolean {
  return superAdminId !== null && viewerId === superAdminId
}

/** Only the Super Admin, and never the Super Admin's own account. */
export function canDeleteAdmin(viewerId: string, targetId: string, superAdminId: string | null): boolean {
  return superAdminId !== null && viewerId === superAdminId && targetId !== superAdminId
}

/** Only the Super Admin, to another (regular) Admin. */
export function canMakeSuperAdmin(viewerId: string, targetId: string, superAdminId: string | null): boolean {
  return canDeleteAdmin(viewerId, targetId, superAdminId)
}

/**
 * The Admins page's Filter (Role) choices and Sort orders. By date added as an admin (User.adminSince): 'default' is
 * the oldest first, 'newest' the newest first; or by name, A to Z or Z to A. Admins without a known date are listed
 * last either way; ties go by name, then the id.
 */
export const ADMIN_ROLES: AdminRoleKey[] = ['superAdmin', 'admin']
export const ADMIN_SORTS = ['default', 'newest', 'name-asc', 'name-desc'] as const
export type AdminSort = (typeof ADMIN_SORTS)[number]
export type AdminSortGroup = 'added' | 'name'
/** The group each sort is listed under in the Sort menu: Date added (the default is its oldest first) or Name. */
export const adminSortGroup = (sort: AdminSort): AdminSortGroup => (sort.startsWith('name-') ? 'name' : 'added')

/**
 * The Sort menu of a tab. On Sent Invitations the default is the newest sent first, on its own (no Date added
 * group), then Name; 'newest' isn't offered there (an old link's ?sort=newest shows the default: see adminTabSort).
 */
export function adminSortMenu(invitations: boolean): { value: AdminSort; group?: AdminSortGroup }[] {
  return ADMIN_SORTS.filter((sort) => !invitations || sort !== 'newest')
    .map((value) => ({ value, ...(invitations && value === 'default' ? {} : { group: adminSortGroup(value) }) }))
}

/** The sort a tab shows: Sent Invitations has no 'newest' (its default is already the newest sent first). */
export const adminTabSort = (sort: AdminSort, invitations: boolean): AdminSort => (invitations && sort === 'newest' ? 'default' : sort)

export function listAdmins(
  admins: User[], superAdminId: string | null, query: string,
  { roles = [], sort = 'default' }: { roles?: AdminRoleKey[]; sort?: AdminSort } = {},
): User[] {
  const needle = query.trim().toLowerCase()
  const byName = (a: User, b: User) => a.name.localeCompare(b.name) || a.id.localeCompare(b.id)
  /** By date added (newest first when `newest`); unknown dates last either way. */
  const byAdded = (newest: boolean) => (a: User, b: User) => {
    const first = a.adminSince ? Date.parse(a.adminSince) : NaN, second = b.adminSince ? Date.parse(b.adminSince) : NaN
    if (Number.isNaN(first) || Number.isNaN(second)) return Number(Number.isNaN(first)) - Number(Number.isNaN(second)) || byName(a, b)
    return (newest ? second - first : first - second) || byName(a, b)
  }
  const orders: Record<AdminSort, (a: User, b: User) => number> = {
    default: byAdded(false),
    newest: byAdded(true),
    'name-asc': byName,
    'name-desc': (a, b) => -byName(a, b),
  }
  return admins
    .filter((admin) => !needle || admin.name.toLowerCase().includes(needle) || admin.email.toLowerCase().includes(needle))
    .filter((admin) => roles.length === 0 || roles.includes(adminRole(admin.id, superAdminId)))
    .sort(orders[sort])
}
