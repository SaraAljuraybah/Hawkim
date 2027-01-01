import { useMemo, useRef, useState } from 'react'
import { flushSync } from 'react-dom'
import { useLocation, useNavigate, useSearchParams } from 'react-router-dom'
import { CircleAlert, CircleCheck, Eye, Info, LoaderCircle, Pencil, Plus, UserCog } from 'lucide-react'
import { AdminRoleBadge } from '../../components/admin/AdminRoleBadge'
import { DeleteAdminButton } from '../../components/admin/DeleteAdminButton'
import { EmailDetail } from '../../components/admin/DetailsCard'
import { CancelInvitationButton, ResendInvitationButton } from '../../components/admin/InvitationActions'
import { AdminInvitationPreview } from '../../components/admin/InvitationPreview'
import { ReactivateAdminButton } from '../../components/admin/ReactivateAdminButton'
import { RefusedBox } from '../../components/admin/RefusedBox'
import { UserAvatar } from '../../components/admin/UserBits'
import { Button } from '../../components/ui/Button'
import { FilterPopover } from '../../components/ui/FilterPopover'
import { IconButton } from '../../components/ui/IconButton'
import { PageLoading } from '../../components/ui/PageLoading'
import { SelectField } from '../../components/ui/SelectField'
import { StatusBadge } from '../../components/ui/StatusBadge'
import { Tabs } from '../../components/ui/Tabs'
import { tabIds } from '../../components/ui/tabIds'
import { TextField } from '../../components/ui/TextField'
import { Tooltip } from '../../components/ui/Tooltip'
import { LIST_TOOLBAR } from '../../components/ui/toolbar'
import { tableStyles } from '../../components/ui/tableStyles'
import { adminsEn } from '../../content/admins.en'
import { filtersEn } from '../../content/filters.en'
import { statusLabelsEn } from '../../content/status.en'
import type { AdminRoleKey } from '../../content/types'
import type { User } from '../../data/mock/types'
import { useDeadlineClock } from '../../hooks/useDeadlineClock'
import { useDocumentTitle } from '../../hooks/useDocumentTitle'
import { useAdminInvitations } from '../../hooks/useStaffInvitations'
import { useSuperAdmin } from '../../hooks/useSuperAdmin'
import {
  ADMIN_ROLES, ADMIN_SORTS, ADMIN_STATUSES, adminRole, adminSortMenu, adminTabSort, administratorsWithStatus, canAddAdmin, canCancelAdminInvitation, canDeleteAdmin,
  canEditAdmin, canManageAdminInvitations, canReactivateAdmin, listAdmins, type AdminSort, type AdminStatus,
} from '../../lib/adminAccess'
import { formatDateTime } from '../../lib/format'
import { listParam, readChoice, readList, updateParams } from '../../lib/pagination'
import { adminAdminEditPath, adminAdminPath } from '../../lib/routes'
import { adminInvitationRows, filterAdminInvitations, INVITATION_STATUSES, invitationStatus, invitedIds, type InvitationStatus } from '../../lib/staffInvitations'
import { useCurrentUser } from '../../state/sessionContext'
import { useUsers } from '../../state/usersContext'

/** Ids of the Active Admins / Deactivated Admins / Sent Invitations tabs and their panel. */
const TAB_ID_PREFIX = 'admin-status'

/** Sent Invitations' Filter chips and badges, as on the Staff page: Sent as waiting (amber), Expired as grey. */
const invitationText = adminsEn.list.invitations
const invitationStatusOptions = INVITATION_STATUSES.map((value) => ({ value, label: invitationText.statuses[value] }))
const INVITATION_BADGES = { sent: 'pending', expired: 'cancelled' } as const
const invitationBadgeLabels = { ...statusLabelsEn, pending: invitationText.statuses.sent, cancelled: invitationText.statuses.expired }

/**
 * Set after deleting an administrator or transferring the role, to say so on the list (`notice`); and by Add Admin,
 * when the viewer may not add Admins (`notAllowed`: why).
 */
export interface AdminAdminsLocationState {
  notice?: string
  notAllowed?: string
}

/**
 * An administrator's permission badge in the list. The Super Admin's explains the role in a tooltip, on hover,
 * keyboard focus (the badge is focusable and described by it) or a tap; Escape closes it.
 */
function RoleBadge({ role }: { role: AdminRoleKey }) {
  if (role !== 'superAdmin') return <AdminRoleBadge role={role} />
  return (
    <Tooltip wide openOnTap text={adminsEn.superAdminTooltip}>
      {(tooltipId) => <AdminRoleBadge role={role} describedBy={tooltipId} />}
    </Tooltip>
  )
}

/**
 * Manage Organization → Admins ("/admin/admins"): the administrators with their role, a Filter (Role) and Sort
 * (in the URL, as on Staff), a search by
 * name or email, and the actions the signed-in administrator may take on each (Delete only for the
 * Super Admin, never on the Super Admin; Edit on the Super Admin only for the Super Admin).
 * As on the Staff page, the Active Admins and Deactivated Admins tabs (`?status=deactivated`, Active Admins by
 * default) sit right above the table, and Search, Filter and Sort apply to the selected tab. Deactivated Admins
 * rows have Preview, and Reactivate (Super Admin only) where Active Admins has Delete.
 *
 * Sent Invitations (`?status=invitations`, as on the Staff page) lists Admins whose invitation isn't activated
 * (get_admin_invitations): any Admin sees it and Previews a row; only the Super Admin can Resend or Cancel (never
 * the Super Admin's own invitation). Its Filter is the invitation's status (`?invitation=`) and its default sort the
 * newest sent first. Invited Admins aren't on Active Admins until they activate their account; a cancelled
 * invitation's Admin is on no tab (Add Admin with their email invites them again).
 */
export function AdminAdminsPage() {
  const content = adminsEn.list
  useDocumentTitle(adminsEn.pageTitle.replace('{page}', content.title))
  const viewer = useCurrentUser()
  // Every profile (deleted ones included); each tab shows its own administrators.
  const { status, users, markInvitationCancelled } = useUsers()
  const superAdmin = useSuperAdmin()
  const navigate = useNavigate()
  const arrivedState = useLocation().state as AdminAdminsLocationState | null
  const [notice, setNotice] = useState(arrivedState?.notice ?? '')
  const [notAllowed, setNotAllowed] = useState(arrivedState?.notAllowed ?? '')
  const [refused, setRefused] = useState<{ title: string; reasons: string[] }>()
  const noticeRef = useRef<HTMLDivElement>(null)
  const refusedRef = useRef<HTMLDivElement>(null)
  const [query, setQuery] = useState('')
  const searchRef = useRef<HTMLInputElement>(null)
  // The Filter (Role) and Sort are in the URL, as on the Staff page: `?role=superAdmin,admin&sort=name-asc`.
  const [params, setParams] = useSearchParams()
  const roles = useMemo(() => ADMIN_ROLES.filter((role) => readList(params, 'role').includes(role)), [params])
  // `?status=deactivated`, `?status=invitations`: the Deactivated Admins and Sent Invitations tabs; Active Admins (the default) leaves it out.
  const adminStatus = readChoice<AdminStatus>(params, 'status', ADMIN_STATUSES, 'active')
  const deactivatedTab = adminStatus === 'deactivated'
  const invitationsTab = adminStatus === 'invitations'
  const sort = adminTabSort(readChoice<AdminSort>(params, 'sort', ADMIN_SORTS, 'default'), invitationsTab)
  // `?invitation=sent,expired`: Sent Invitations' Filter (none: All).
  const invitationStatuses = useMemo(() => INVITATION_STATUSES.filter((value) => readList(params, 'invitation').includes(value)), [params])
  const selectTab = (next: AdminStatus) => setParams((current) => updateParams(current, { status: next }, { status: 'active' }), { replace: true })
  const hasFilters = query.trim().length > 0 || sort !== 'default' || (invitationsTab ? invitationStatuses.length > 0 : roles.length > 0)
  const setRoles = (next: string[]) => setParams((current) => updateParams(current, { role: listParam(next) }, { role: '' }), { replace: true })
  const setInvitationStatuses = (next: string[]) => setParams((current) => updateParams(current, { invitation: listParam(next) }, { invitation: '' }), { replace: true })
  const setSort = (next: AdminSort) => setParams((current) => updateParams(current, { sort: next }, { sort: 'default' }), { replace: true })
  function clearFilters() {
    setQuery('')
    setParams((current) => updateParams(current, { role: undefined, invitation: undefined, sort: undefined }, {}), { replace: true })
    searchRef.current?.focus()
  }

  // Admins whose invitation isn't activated are never on Active Admins. If the invitations can't be read, Active
  // Admins lists everyone, as it did before Sent Invitations.
  const adminInvitations = useAdminInvitations()
  const invited = useMemo(() => invitedIds(adminInvitations.invitations), [adminInvitations.invitations])
  const admins = useMemo(
    () => (adminStatus === 'invitations' ? [] : administratorsWithStatus(users, adminStatus, invited)), [users, adminStatus, invited])
  const superAdminId = superAdmin.superAdminId
  const visible = useMemo(() => listAdmins(admins, superAdminId, query, { roles, sort }), [admins, superAdminId, query, roles, sort])
  const allInvitationRows = useMemo(() => adminInvitationRows(users, adminInvitations.invitations), [users, adminInvitations.invitations])
  // The next expiry among the rows, so a Sent row turns Expired (and Resend works) when its 24 hours are over.
  const nextExpiry = useMemo(() => {
    const upcoming = allInvitationRows.filter((row) => !row.invitation.expired).map((row) => Date.parse(row.invitation.expiresAt))
    return upcoming.length > 0 ? new Date(Math.min(...upcoming)).toISOString() : undefined
  }, [allInvitationRows])
  const now = useDeadlineClock(nextExpiry, invitationsTab)
  const visibleInvitations = useMemo(
    () => filterAdminInvitations(allInvitationRows, { query, statuses: invitationStatuses, sort }, now),
    [allInvitationRows, query, invitationStatuses, sort, now],
  )
  const [previewing, setPreviewing] = useState<User>()
  const loading = status === 'loading' || superAdmin.status === 'loading'
  // Only the Super Admin can edit, delete or reactivate Admins (20270101130000: editing too), so only they get those
  // columns (no empty column for anyone else). (Worked out only when there are rows to show.)
  const showLast = visible.length > 0 && superAdmin.status === 'ready' && canReactivateAdmin(viewer.id, superAdminId)
  // A deleted Admin can't be edited: Deactivated Admins has Preview, then Reactivate.
  const actionKeys = deactivatedTab
    ? (showLast ? (['preview', 'reactivate'] as const) : (['preview'] as const))
    : (showLast ? (['preview', 'edit', 'delete'] as const) : (['preview'] as const))
  const panelIds = tabIds(TAB_ID_PREFIX, adminStatus)
  const failed = status === 'error' || superAdmin.status === 'error'

  function deleted(message: string) {
    flushSync(() => {
      setRefused(undefined)
      setNotAllowed('')
      setNotice(message)
    })
    // The row is gone: focus the notice instead.
    noticeRef.current?.focus()
  }
  function refuse(title: string, reasons: string[]) {
    flushSync(() => {
      setNotice('')
      setNotAllowed('')
      setRefused({ title, reasons })
    })
    refusedRef.current?.focus()
  }

  // Each action on its own, so the table can put them in their columns (an action the viewer can't take: nothing).
  const actionButtons = (admin: User) => ({
    preview: <IconButton label={content.actions.view.replace('{name}', admin.name)} icon={Eye} onClick={() => navigate(adminAdminPath(admin.id))} />,
    edit: canEditAdmin(viewer.id, admin.id, superAdminId) ? (
      <IconButton label={content.actions.edit.replace('{name}', admin.name)} icon={Pencil} onClick={() => navigate(adminAdminEditPath(admin.id))} />
    ) : null,
    delete: canDeleteAdmin(viewer.id, admin.id, superAdminId) ? <DeleteAdminButton admin={admin} onDeleted={deleted} onFailed={refuse} /> : null,
    reactivate: canReactivateAdmin(viewer.id, superAdminId) ? <ReactivateAdminButton admin={admin} onReactivated={deleted} onRefused={refuse} /> : null,
  })
  // The cards (below md) keep the actions together at the end.
  const actions = (admin: User) => {
    const buttons = actionButtons(admin)
    return <div className="flex justify-end gap-1">{actionKeys.map((action) => <span key={action} className="contents">{buttons[action]}</span>)}</div>
  }

  // Sent Invitations' actions: Preview for every Admin; Resend and Cancel for the Super Admin only (Cancel never on
  // their own invitation). A refusal saying the person already activated, or the invitation was cancelled
  // elsewhere, reads the list again.
  function invitationRefused(title: string, reasons: string[], reason: string) {
    refuse(title, reasons)
    if (reason === 'already-activated' || reason === 'cancelled' || reason === 'not-found') void adminInvitations.reload()
  }
  // A cancelled invitation is marked in the people list too, so Add Admin re-invites them without a reload.
  const cancelInvitation = async (userId: string) => {
    const result = await adminInvitations.cancel(userId)
    if (result.ok) markInvitationCancelled(userId)
    return result
  }
  // (Worked out only when there are rows to show, as the Delete column.)
  const manageInvitations = () => superAdmin.status === 'ready' && canManageAdminInvitations(viewer.id, superAdminId)
  const invitationActions = (admin: User, expired: boolean) => (
    <div className="flex justify-end gap-1">
      <IconButton label={invitationText.actions.preview.replace('{name}', admin.name)} icon={Eye} onClick={() => setPreviewing(admin)} />
      {manageInvitations() && (
        <ResendInvitationButton user={admin} expired={expired} resend={adminInvitations.resend} onSent={deleted} onRefused={invitationRefused} text={invitationText} />
      )}
      {manageInvitations() && canCancelAdminInvitation(viewer.id, admin.id, superAdminId) && (
        <CancelInvitationButton user={admin} cancel={cancelInvitation} onCancelled={deleted} onRefused={invitationRefused} text={invitationText} />
      )}
    </div>
  )
  const copyEmail = (admin: User) => (
    <EmailDetail email={admin.email} copyLabel={invitationText.copyEmail.replace('{name}', admin.name)} copiedText={invitationText.copied} failedText={invitationText.copyFailed} />
  )
  const invitationBadge = (state: InvitationStatus) => <StatusBadge status={INVITATION_BADGES[state]} labels={invitationBadgeLabels} />

  return (
    <>
      <div className="flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <h1 className="text-2xl tracking-tight sm:text-3xl">{content.title}</h1>
          <p className="mt-2 max-w-2xl text-text-gray">{content.description}</p>
        </div>
        {/* Only the Super Admin adds Admins (the database refuses anyone else as well). */}
        {superAdmin.status === 'ready' && canAddAdmin(viewer.id, superAdminId) && (
          <Button to={content.add.href} className="shrink-0 self-start sm:self-auto">
            <Plus aria-hidden="true" className="size-4" strokeWidth={2} />
            {content.add.label}
          </Button>
        )}
      </div>

      <div role="status" ref={noticeRef} tabIndex={-1} className="rounded-lg focus:outline-none">
        {notAllowed && (
          <p className="mt-6 flex items-center gap-2 rounded-lg border border-status-pending-fg/25 bg-status-pending-bg px-4 py-3 text-sm font-medium text-status-pending-fg">
            <CircleAlert aria-hidden="true" className="size-4 shrink-0" strokeWidth={2} />
            {notAllowed}
          </p>
        )}
        {notice && (
          <p className="mt-6 flex items-center gap-2 rounded-lg border border-status-approved-fg/25 bg-status-approved-bg px-4 py-3 text-sm font-medium text-status-approved-fg">
            <CircleCheck aria-hidden="true" className="size-4 shrink-0" strokeWidth={2} />
            {notice}
          </p>
        )}
      </div>
      {refused && <RefusedBox ref={refusedRef} title={refused.title} messages={refused.reasons} />}

      {/* Search | Filter | Sort, the same row as on every list page. */}
      <div className={`mt-8 ${LIST_TOOLBAR}`}>
        <TextField
          ref={searchRef}
          className="min-w-0"
          name="search"
          type="search"
          label={content.search.label}
          placeholder={content.search.placeholder}
          autoComplete="off"
          spellCheck={false}
          value={query}
          onChange={(event) => setQuery(event.target.value)}
        />
        {/* The Filter field of every list page, with one section: Role (Sent Invitations: the invitation's status). */}
        {invitationsTab ? (
          <FilterPopover className="relative min-w-0 lg:static" label={filtersEn.label} allLabel={invitationText.filter.all} title={filtersEn.title} clearLabel={filtersEn.clearAll}
            onClear={() => setInvitationStatuses([])}
            sections={[
              { id: 'invitation', legend: invitationText.filter.legend, options: invitationStatusOptions, value: invitationStatuses,
                onChange: setInvitationStatuses, emptyText: '', summary: invitationText.filter.count },
            ]} />
        ) : (
          <FilterPopover className="relative min-w-0 lg:static" label={filtersEn.label} allLabel={filtersEn.all} title={filtersEn.title} clearLabel={filtersEn.clearAll}
            onClear={() => setRoles([])}
            sections={[
              { id: 'role', legend: content.role.legend, options: ADMIN_ROLES.map((role) => ({ value: role, label: adminsEn.roles[role] })),
                value: roles, onChange: setRoles, emptyText: '', summary: content.role.count },
            ]} />
        )}
        <SelectField className="min-w-0" name="adminSort" label={content.sort.label} value={sort}
          options={adminSortMenu(invitationsTab).map(({ value, group }) => ({ value,
            label: value === 'default' && invitationsTab ? content.sort.invitationsDefault : content.sort.options[value],
            ...(group ? { group: content.sort.groups[group] } : {}) }))}
          onChange={(event) => setSort(event.target.value as AdminSort)} />
      </div>

      {/* Sent Invitations: how long a link works, above the tabs and the table. */}
      {invitationsTab && !loading && !failed && (
        <p className="mt-6 flex items-center gap-1.5 text-sm text-text-gray">
          <Info aria-hidden="true" className="size-4 shrink-0" strokeWidth={2} />
          {invitationText.note}
        </p>
      )}

      {loading ? (
        <p role="status" className="mt-6 flex items-center gap-2 text-sm font-medium text-text-gray">
          <LoaderCircle aria-hidden="true" className="size-4 motion-safe:animate-spin" strokeWidth={1.75} />
          {content.loading}
        </p>
      ) : failed ? (
        <div role="alert" className="mt-6 flex flex-wrap items-center gap-3 rounded-lg border border-status-rejected-fg/25 bg-status-rejected-bg px-4 py-3 text-sm text-status-rejected-fg">
          <span className="font-medium">{content.loadFailed}</span>
          {/* The people come with the rest of the portal; a reload reads them again. */}
          <Button variant="secondary" size="sm" onClick={() => (status === 'error' ? window.location.reload() : superAdmin.reload())}>
            {content.retry}
          </Button>
        </div>
      ) : (
        <>
          {/* Active Admins | Deactivated Admins, as on the Staff page (they replace the count): on top of the table frame
              and lined up with its left edge; Clear Filters (when something is set) at the right of the same row. */}
          <div className={`${invitationsTab ? 'mt-3' : 'mt-6'} flex flex-wrap items-end justify-between gap-x-4 gap-y-2`}>
            <Tabs
              className="order-last sm:order-first"
              variant="folder"
              items={ADMIN_STATUSES.map((key) => ({ key, label: content.tabs[key] }))}
              selected={adminStatus}
              onSelect={selectTab}
              label={content.tabs.label}
              idPrefix={TAB_ID_PREFIX}
            />
            {hasFilters && <Button size="sm" variant="secondary" className="mb-2 ml-auto" onClick={clearFilters}>{content.clearFilters}</Button>}
          </div>

          <div role="tabpanel" id={panelIds.panel} aria-labelledby={panelIds.tab}>
          {invitationsTab ? (
            adminInvitations.status === 'loading' ? (
              <div className="rounded-xl rounded-tl-none border border-beige bg-white px-6 py-14">
                <PageLoading />
              </div>
            ) : adminInvitations.status === 'failed' || visibleInvitations.length === 0 ? (
              <div className="flex flex-col items-center rounded-xl rounded-tl-none border border-beige bg-white px-6 py-14 text-center">
                <span aria-hidden="true" className="inline-flex size-12 items-center justify-center rounded-lg bg-beige text-maroon">
                  <UserCog className="size-6" strokeWidth={1.75} />
                </span>
                <p role="status" className="mt-4 text-text-gray">
                  {adminInvitations.status === 'failed' ? invitationText.loadFailed : invitationText.empty}
                </p>
              </div>
            ) : (
              <div className={`${tableStyles.frame} rounded-tl-none`}>
                {/* Table — md and up */}
                <div className={tableStyles.wide}>
                  <table aria-label={invitationText.tableLabel} className={`${tableStyles.table} [&_thead_th:first-child]:rounded-tl-none`}>
                    <thead className={tableStyles.head}>
                      <tr>
                        <th scope="col" className={tableStyles.headCell}>{invitationText.columns.name}</th>
                        <th scope="col" className={tableStyles.headCell}>{invitationText.columns.email}</th>
                        <th scope="col" className={tableStyles.headCell}>{invitationText.columns.status}</th>
                        <th scope="col" className={tableStyles.headCell}>{invitationText.columns.sentDate}</th>
                        <th scope="col" className={`${tableStyles.headCell} text-right`}>{invitationText.columns.actions}</th>
                      </tr>
                    </thead>
                    <tbody className={tableStyles.body}>
                      {visibleInvitations.map(({ user: admin, invitation }) => {
                        const state = invitationStatus(invitation, now)
                        return (
                          <tr key={admin.id}>
                            <th scope="row" className={tableStyles.rowHeader}>
                              <span className="flex items-center gap-3">
                                <UserAvatar user={admin} />
                                {admin.name}
                              </span>
                            </th>
                            <td className={`${tableStyles.cell} text-text-gray`}>{copyEmail(admin)}</td>
                            <td className={tableStyles.cell}>{invitationBadge(state)}</td>
                            <td className={`${tableStyles.cell} text-text-gray whitespace-nowrap`}>
                              <time dateTime={invitation.sentAt}>{formatDateTime(invitation.sentAt)}</time>
                            </td>
                            <td className={tableStyles.cell}>{invitationActions(admin, state === 'expired')}</td>
                          </tr>
                        )
                      })}
                    </tbody>
                  </table>
                </div>

                {/* Stacked cards — below md */}
                <ul aria-label={invitationText.tableLabel} className={tableStyles.cards}>
                  {visibleInvitations.map(({ user: admin, invitation }) => {
                    const state = invitationStatus(invitation, now)
                    return (
                      <li key={admin.id} className="flex gap-3 p-4">
                        <UserAvatar user={admin} />
                        <div className="min-w-0 flex-1">
                          <p className="text-sm font-medium break-words text-maroon">{admin.name}</p>
                          <dl className="mt-1 grid grid-cols-[auto_minmax(0,1fr)] gap-x-2 gap-y-0.5 text-sm">
                            <dt className="text-text-gray">{invitationText.columns.email}</dt>
                            <dd className="min-w-0 text-maroon">{copyEmail(admin)}</dd>
                            <dt className="text-text-gray">{invitationText.columns.sentDate}</dt>
                            <dd className="text-maroon"><time dateTime={invitation.sentAt}>{formatDateTime(invitation.sentAt)}</time></dd>
                          </dl>
                          <div className="mt-2">{invitationBadge(state)}</div>
                          <div className="mt-3 flex justify-end">{invitationActions(admin, state === 'expired')}</div>
                        </div>
                      </li>
                    )
                  })}
                </ul>
              </div>
            )
          ) : visible.length === 0 ? (
            <div className="flex flex-col items-center rounded-xl rounded-tl-none border border-beige bg-white px-6 py-14 text-center">
              <span aria-hidden="true" className="inline-flex size-12 items-center justify-center rounded-lg bg-beige text-maroon">
                <UserCog className="size-6" strokeWidth={1.75} />
              </span>
              {/* Announced when switching tabs or searching leaves nothing to show */}
              <p role="status" className="mt-4 text-text-gray">
                {admins.length > 0 ? content.noMatches : deactivatedTab ? content.emptyDeactivated : content.empty}
              </p>
            </div>
          ) : (
            <div className={`${tableStyles.frame} rounded-tl-none`}>
              {/* Table — md and up */}
              <div className={tableStyles.wide}>
                {/* The first heading's corner is square, under the tabs. */}
                <table aria-label={content.tableLabel} className={`${tableStyles.table} [&_thead_th:first-child]:rounded-tl-none`}>
                  {/* The action columns are as wide as on Divisions and Departments (6rem each). */}
                  <colgroup><col /><col /><col /><col />{actionKeys.map((action) => <col key={action} className={tableStyles.actionCol} />)}</colgroup>
                  <thead className={tableStyles.head}>
                    <tr>
                      <th scope="col" className={tableStyles.headCell}>{content.columns.name}</th>
                      <th scope="col" className={tableStyles.headCell}>{content.columns.email}</th>
                      <th scope="col" className={tableStyles.headCell}>{content.columns.phone}</th>
                      <th scope="col" className={tableStyles.headCell}>{content.columns.role}</th>
                      {/* One column per action, each heading centred above its button, as on Divisions and Departments. */}
                      {actionKeys.map((action) => <th key={action} scope="col" className={tableStyles.actionHead}>{content.columns[action]}</th>)}
                    </tr>
                  </thead>
                  <tbody className={tableStyles.body}>
                    {visible.map((admin) => (
                      <tr key={admin.id}>
                        <th scope="row" className={tableStyles.rowHeader}>
                          <span className="flex items-center gap-3">
                            <UserAvatar user={admin} />
                            {admin.name}
                          </span>
                        </th>
                        <td className={`${tableStyles.cell} text-text-gray`}>
                          <EmailDetail email={admin.email} copyLabel={adminsEn.details.copyEmail.replace('{name}', admin.name)} copiedText={adminsEn.details.copied} failedText={adminsEn.details.copyFailed} />
                        </td>
                        <td className={`${tableStyles.cell} whitespace-nowrap text-text-gray`}>{admin.phone ?? content.none}</td>
                        <td className={tableStyles.cell}>
                          <RoleBadge role={adminRole(admin.id, superAdminId)} />
                        </td>
                        {/* An action the viewer can't take (e.g. Delete on the Super Admin) leaves its cell empty, so the columns stay aligned. */}
                        {actionKeys.map((action) => (
                          <td key={action} className={tableStyles.actionCell}>{actionButtons(admin)[action]}</td>
                        ))}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>

              {/* Stacked cards — below md */}
              <ul aria-label={content.tableLabel} className={tableStyles.cards}>
                {visible.map((admin) => (
                  <li key={admin.id} className="flex gap-3 p-4">
                    <UserAvatar user={admin} />
                    <div className="min-w-0 flex-1">
                      <p className="text-sm font-medium break-words text-maroon">{admin.name}</p>
                      <dl className="mt-1 grid grid-cols-[auto_minmax(0,1fr)] gap-x-2 gap-y-0.5 text-sm">
                        <dt className="text-text-gray">{content.columns.email}</dt>
                        <dd className="min-w-0 text-maroon">
                          <EmailDetail email={admin.email} copyLabel={adminsEn.details.copyEmail.replace('{name}', admin.name)} copiedText={adminsEn.details.copied} failedText={adminsEn.details.copyFailed} />
                        </dd>
                        <dt className="text-text-gray">{content.columns.phone}</dt>
                        <dd className="text-maroon">{admin.phone ?? content.none}</dd>
                      </dl>
                      <div className="mt-2"><RoleBadge role={adminRole(admin.id, superAdminId)} /></div>
                      <div className="mt-3 flex justify-end">{actions(admin)}</div>
                    </div>
                  </li>
                ))}
              </ul>
            </div>
          )}
          </div>
        </>
      )}
      {previewing && (
        <AdminInvitationPreview user={previewing} role={adminRole(previewing.id, superAdminId)} onClose={() => setPreviewing(undefined)} />
      )}
    </>
  )
}
