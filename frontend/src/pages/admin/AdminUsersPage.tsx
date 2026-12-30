import { useMemo, useRef, useState } from 'react'
import { flushSync } from 'react-dom'
import { useLocation, useNavigate, useSearchParams } from 'react-router-dom'
import { CircleAlert, CircleCheck, Eye, Info, Pencil, Plus, Users } from 'lucide-react'
import { EmailDetail } from '../../components/admin/DetailsCard'
import { DeleteUserButton } from '../../components/admin/DeleteUserButton'
import { CancelInvitationButton, ResendInvitationButton } from '../../components/admin/InvitationActions'
import { InvitationPreview } from '../../components/admin/InvitationPreview'
import { ReactivateUserButton } from '../../components/admin/ReactivateUserButton'
import { PermissionBadges, UserAvatar } from '../../components/admin/UserBits'
import { Button } from '../../components/ui/Button'
import { IconButton } from '../../components/ui/IconButton'
import { FilterPopover } from '../../components/ui/FilterPopover'
import { PageLoading } from '../../components/ui/PageLoading'
import { SelectField } from '../../components/ui/SelectField'
import { StatusBadge } from '../../components/ui/StatusBadge'
import { Tabs } from '../../components/ui/Tabs'
import { tabIds } from '../../components/ui/tabIds'
import { TextField } from '../../components/ui/TextField'
import { tableStyles } from '../../components/ui/tableStyles'
import { LIST_TOOLBAR } from '../../components/ui/toolbar'
import { adminEn } from '../../content/admin.en'
import { filtersEn } from '../../content/filters.en'
import { statusLabelsEn } from '../../content/status.en'
import { usersEn } from '../../content/users.en'
import type { User } from '../../data/mock/types'
import { useDeadlineClock } from '../../hooks/useDeadlineClock'
import { useDocumentTitle } from '../../hooks/useDocumentTitle'
import { useStaffInvitations } from '../../hooks/useStaffInvitations'
import { formatDateTime } from '../../lib/format'
import { departmentsKept, filterSelection, organizationFilterData, OTHERS_FILTER, ROLE_FILTERS, type RoleFilter } from '../../lib/organization'
import { listParam, readChoice, readList, updateParams } from '../../lib/pagination'
import { adminUserEditPath, adminUserPath } from '../../lib/routes'
import { filterInvitations, INVITATION_STATUSES, invitationRows, invitationStatus, invitedIds, type InvitationStatus } from '../../lib/staffInvitations'
import { clearedStaffParams, divisionLabel, filterUsers, STAFF_SORTS, STAFF_STATUSES, staffSortMenu, staffTabSort, staffWithStatus, type StaffSort, type StaffStatus } from '../../lib/userAdmin'
import { useDepartments } from '../../state/departmentsContext'
import { useUsers } from '../../state/usersContext'

/**
 * The Permission chips, labelled as on the badges: Author, Reviewer and Approver (Admins are on the Admins page),
 * then Others (none of the three), the same choices and rule as Organizational Structure's filter.
 */
const permissionOptions = ROLE_FILTERS.map((role) => ({ value: role, label: role === OTHERS_FILTER ? filtersEn.permission.others : usersEn.permissions[role] }))

/** Sent Invitations' Filter chips: Sent and Expired (none chosen: All). */
const invitationText = adminEn.usersList.invitations
const invitationStatusOptions = INVITATION_STATUSES.map((value) => ({ value, label: invitationText.statuses[value] }))
/** The badge of each invitation status: Sent as waiting (amber), Expired as the review requests' expired (grey). */
const INVITATION_BADGES = { sent: 'pending', expired: 'cancelled' } as const
const invitationBadgeLabels = { ...statusLabelsEn, pending: invitationText.statuses.sent, cancelled: invitationText.statuses.expired }

/** Ids of the Active Staff / Deactive Staff / Sent Invitations tabs and their panel. */
const TAB_ID_PREFIX = 'staff-status'

/** Set after deleting (or reactivating) a user, to say so on the list. */
export interface AdminUsersLocationState {
  deleted?: string
}

/**
 * Staff ("/admin/users", PBI 17): one search, the Filter (Division, Department and Permission, several of each,
 * kept in the URL), Sort by name (in the URL too), Clear Filters, then the Active Staff, Deactive Staff and Sent
 * Invitations tabs (`?status=deactivated`, `?status=invitations`, Active Staff by default) right above the table.
 * Search, Filter and Sort apply to the selected tab's staff only. Active Staff rows have Delete (it deactivates
 * them); Deactive Staff rows have Reactivate in that column. Administrators aren't staff: they are on Manage
 * Organization → Admins.
 *
 * Sent Invitations lists staff whose invitation isn't activated yet (get_staff_invitations): the search matches
 * the full name and email, Sort is the same, and the Filter offers the invitation's status instead (`?invitation=`).
 * They aren't on Active Staff until they activate their account; a cancelled invitation's person is on no tab.
 */
export function AdminUsersPage() {
  const content = adminEn.usersList
  useDocumentTitle(adminEn.pageTitle.replace('{page}', content.title))
  // Every profile (deactivated ones included); each tab shows its own staff.
  const { users: everyone, markInvitationCancelled } = useUsers()
  const { activeDepartments, activeDivisions, getDepartment } = useDepartments()
  const navigate = useNavigate()
  const arrived = (useLocation().state as AdminUsersLocationState | null)?.deleted
  const [notice, setNotice] = useState(arrived ?? '')
  const [refused, setRefused] = useState<{ title: string; reasons: string[] }>()
  const noticeRef = useRef<HTMLDivElement>(null)
  const refusedRef = useRef<HTMLDivElement>(null)

  const [query, setQuery] = useState('')
  const searchRef = useRef<HTMLInputElement>(null)
  // The Filter is in the URL (`?division=a,b&dept=x,y&permission=author,reviewer`); the Department chips follow the
  // selected divisions, and choices no longer offered (an old link) are dropped.
  const [params, setParams] = useSearchParams()
  // Every active division, those with no departments yet included (choosing one shows no staff).
  const filterData = useMemo(() => organizationFilterData(activeDivisions, activeDepartments), [activeDivisions, activeDepartments])
  const { divisionChoices, divisions, groups: departmentGroups, departments: departmentIds } = useMemo(
    () => filterSelection(filterData, readList(params, 'division'), readList(params, 'dept')), [filterData, params])
  // An old link's ?permission=admin is ignored.
  const permissions = useMemo(() => ROLE_FILTERS.filter((role) => readList(params, 'permission').includes(role)), [params])
  // `?status=deactivated`: the Deactive Staff tab; Active Staff (the default) leaves it out.
  const status = readChoice<StaffStatus>(params, 'status', STAFF_STATUSES, 'active')
  const deactivatedTab = status === 'deactivated'
  const invitationsTab = status === 'invitations'
  // `?sort=name-desc`, `?sort=division-desc` and so on (STAFF_SORTS); the default order leaves it out. On the staff
  // tabs, A to Z by name is the default itself.
  const sort = staffTabSort(readChoice<StaffSort>(params, 'sort', STAFF_SORTS, 'default'), invitationsTab)
  // Staff whose invitation isn't activated are never on Active Staff. If the invitations can't be read,
  // Active Staff lists everyone, as it did before Sent Invitations.
  const staffInvitations = useStaffInvitations()
  const invited = useMemo(() => invitedIds(staffInvitations.invitations), [staffInvitations.invitations])
  const tabStaff = useMemo(() => (invitationsTab ? [] : staffWithStatus(everyone, status, invited)), [everyone, status, invitationsTab, invited])
  const selectTab = (next: StaffStatus) => setParams((current) => updateParams(current, { status: next }, { status: 'active' }), { replace: true })
  // `?invitation=sent,expired`: Sent Invitations' Filter (none: All).
  const invitationStatuses = useMemo(() => INVITATION_STATUSES.filter((value) => readList(params, 'invitation').includes(value)), [params])
  const hasFilters = query.trim().length > 0 || sort !== 'default' ||
    (invitationsTab ? invitationStatuses.length > 0 : divisions.length > 0 || departmentIds.length > 0 || permissions.length > 0)
  const visible = useMemo(
    () => filterUsers(tabStaff, getDepartment, { query, divisions, departmentIds, permissions, sort }, usersEn.permissions),
    [tabStaff, getDepartment, query, divisions, departmentIds, permissions, sort],
  )
  const allInvitationRows = useMemo(() => invitationRows(everyone, staffInvitations.invitations), [everyone, staffInvitations.invitations])
  // The next expiry among the rows, so a Sent row turns Expired (and Resend works) when its 24 hours are over.
  const nextExpiry = useMemo(() => {
    // Those the database read as still Sent; one already past only refreshes the clock once.
    const upcoming = allInvitationRows.filter((row) => !row.invitation.expired).map((row) => Date.parse(row.invitation.expiresAt))
    return upcoming.length > 0 ? new Date(Math.min(...upcoming)).toISOString() : undefined
  }, [allInvitationRows])
  const now = useDeadlineClock(nextExpiry, invitationsTab)
  const visibleInvitations = useMemo(
    () => filterInvitations(allInvitationRows, getDepartment, { query, statuses: invitationStatuses, sort }, now),
    [allInvitationRows, getDepartment, query, invitationStatuses, sort, now],
  )
  const [previewing, setPreviewing] = useState<User>()
  const setSort = (next: StaffSort) => setParams((current) => updateParams(current, { sort: next }, { sort: 'default' }), { replace: true })
  // Replacing the URL: no history entry per click. Deselecting a division also deselects its departments (one update).
  const setFilter = (changes: { division?: string[]; dept?: string[]; permission?: string[]; invitation?: string[] }) => setParams((current) => updateParams(current,
    Object.fromEntries(Object.entries(changes).map(([name, ids]) => [name, listParam(ids)])), { division: '', dept: '', permission: '', invitation: '' }), { replace: true })
  const setDivisions = (ids: string[]) => setFilter({ division: ids, dept: departmentsKept(filterData, ids, departmentIds) })
  function clearFilters() {
    setQuery('')
    setParams(clearedStaffParams, { replace: true })
    searchRef.current?.focus()
  }
  function deleted(message: string) {
    flushSync(() => {
      setRefused(undefined)
      setNotice(message)
    })
    // The row is gone: focus the notice instead.
    noticeRef.current?.focus()
  }
  function refuse(title: string, reasons: string[]) {
    flushSync(() => {
      setNotice('')
      setRefused({ title, reasons })
    })
    refusedRef.current?.focus()
  }

  const divisionText = (user: User) => divisionLabel(getDepartment(user.departmentId)) || content.none
  // Each action on its own, for its column in the table; the cards (below md) keep them together.
  const actionButtons = (user: User) => ({
    preview: <IconButton label={content.actions.view.replace('{name}', user.name)} icon={Eye} onClick={() => navigate(adminUserPath(user.id))} />,
    edit: <IconButton label={content.actions.edit.replace('{name}', user.name)} icon={Pencil} onClick={() => navigate(adminUserEditPath(user.id))} />,
    // The last column: Delete on Active Staff, Reactivate on Deactive Staff.
    action: user.deletedAt
      ? <ReactivateUserButton user={user} onReactivated={deleted} onRefused={refuse} />
      : <DeleteUserButton user={user} onDeleted={deleted} onRefused={refuse} />,
  })
  const actions = (user: User) => {
    const buttons = actionButtons(user)
    return <div className="flex justify-end gap-1">{buttons.preview}{buttons.edit}{buttons.action}</div>
  }
  const panelIds = tabIds(TAB_ID_PREFIX, status)

  // Sent Invitations' actions. A refusal saying the person already activated reads the list again (they are
  // on Active Staff now); so does one saying the invitation was cancelled elsewhere.
  function invitationRefused(title: string, reasons: string[], reason: string) {
    refuse(title, reasons)
    if (reason === 'already-activated' || reason === 'cancelled' || reason === 'not-found') void staffInvitations.reload()
  }
  // A cancelled invitation is marked in the people list too, so Add Staff re-invites them without a reload.
  const cancelInvitation = async (userId: string) => {
    const result = await staffInvitations.cancel(userId)
    if (result.ok) markInvitationCancelled(userId)
    return result
  }
  const invitationCell = (user: User, expired: boolean) => ({
    preview: <IconButton label={invitationText.actions.preview.replace('{name}', user.name)} icon={Eye} onClick={() => setPreviewing(user)} />,
    resend: <ResendInvitationButton user={user} expired={expired} resend={staffInvitations.resend} onSent={deleted} onRefused={invitationRefused} />,
    cancel: <CancelInvitationButton user={user} cancel={cancelInvitation} onCancelled={deleted} onRefused={invitationRefused} />,
  })
  // Always all three, in this order, whatever the status (Resend is disabled while the link works).
  const invitationActions = (user: User, expired: boolean) => {
    const buttons = invitationCell(user, expired)
    return <div className="flex justify-end gap-1">{buttons.preview}{buttons.resend}{buttons.cancel}</div>
  }
  const copyEmail = (user: User) => (
    <EmailDetail email={user.email} copyLabel={invitationText.copyEmail.replace('{name}', user.name)} copiedText={invitationText.copied} failedText={invitationText.copyFailed} />
  )
  const invitationBadge = (status: InvitationStatus) => <StatusBadge status={INVITATION_BADGES[status]} labels={invitationBadgeLabels} />

  return (
    <>
      <div className="flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <h1 className="text-2xl tracking-tight sm:text-3xl">{content.title}</h1>
          <p className="mt-2 text-text-gray">{content.subtitle}</p>
        </div>
        <Button to={content.addUser.href} className="shrink-0 self-start sm:self-auto">
          <Plus aria-hidden="true" className="size-4" strokeWidth={2} />
          {content.addUser.label}
        </Button>
      </div>

      <div role="status" ref={noticeRef} tabIndex={-1} className="rounded-lg focus:outline-none">
        {notice && (
          <p className="mt-6 flex items-center gap-2 rounded-lg border border-status-approved-fg/25 bg-status-approved-bg px-4 py-3 text-sm font-medium text-status-approved-fg">
            <CircleCheck aria-hidden="true" className="size-4 shrink-0" strokeWidth={2} />
            {notice}
          </p>
        )}
      </div>
      {refused && (
        <div ref={refusedRef} role="alert" tabIndex={-1} className="mt-6 rounded-lg border border-status-rejected-fg/25 bg-status-rejected-bg px-4 py-3 text-sm text-status-rejected-fg focus:outline-none">
          <p className="flex items-start gap-2 font-semibold">
            <CircleAlert aria-hidden="true" className="mt-0.5 size-4 shrink-0" strokeWidth={2} />
            {refused.title}
          </p>
          <ul className="mt-1.5 list-disc space-y-1 pl-11">
            {refused.reasons.map((reason) => <li key={reason}>{reason}</li>)}
          </ul>
        </div>
      )}

      {/* Search | Filter | Sort, the same row as on every list page; from lg the Filter panel lines up with its right edge. */}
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
        {/* The Filter field of every list page. */}
        {invitationsTab ? (
          <FilterPopover className="relative min-w-0 lg:static" label={filtersEn.label} allLabel={invitationText.filter.all} title={filtersEn.title} clearLabel={filtersEn.clearAll}
            onClear={() => setFilter({ invitation: [] })}
            sections={[
              { id: 'invitation', legend: invitationText.filter.legend, options: invitationStatusOptions, value: invitationStatuses,
                onChange: (next) => setFilter({ invitation: next }), emptyText: '', summary: invitationText.filter.count },
            ]} />
        ) : (
        <FilterPopover className="relative min-w-0 lg:static" label={filtersEn.label} allLabel={filtersEn.all} title={filtersEn.title} clearLabel={filtersEn.clearAll}
          onClear={() => setFilter({ division: [], dept: [], permission: [] })}
          sections={[
            { id: 'division', legend: filtersEn.division.legend, options: divisionChoices, value: divisions, onChange: setDivisions,
              emptyText: filtersEn.division.empty, summary: filtersEn.division.count, scrollable: true },
            { id: 'department', legend: filtersEn.department.legend, value: departmentIds, onChange: (ids) => setFilter({ dept: ids }),
              emptyText: filtersEn.department.empty, summary: filtersEn.department.count, scrollable: true,
              groups: departmentGroups },
            { id: 'permission', legend: filtersEn.permission.legend, options: permissionOptions, value: permissions,
              onChange: (next) => setFilter({ permission: next as RoleFilter[] }), emptyText: '', summary: filtersEn.permission.count },
          ]} />
        )}
        <SelectField className="min-w-0" name="staffSort" label={content.sort.label} value={sort}
          options={staffSortMenu(invitationsTab).map(({ value, group }) => ({ value,
            label: value === 'default' && invitationsTab ? content.sort.invitationsDefault : content.sort.options[value],
            ...(group ? { group: content.sort.groups[group] } : {}) }))}
          onChange={(event) => setSort(event.target.value as StaffSort)} />
      </div>

      {/* Sent Invitations: how long a link works, above the tabs and the table. */}
      {invitationsTab && (
        <p className="mt-6 flex items-center gap-1.5 text-sm text-text-gray">
          <Info aria-hidden="true" className="size-4 shrink-0" strokeWidth={2} />
          {invitationText.note}
        </p>
      )}

      {/* Active Staff | Deactive Staff | Sent Invitations, right under Search | Filter | Sort, side by side on top of
          the table frame and lined up with its left edge; Clear Filters (when something is set) at the right of the same row. */}
      <div className={`${invitationsTab ? 'mt-3' : 'mt-6'} flex flex-wrap items-end justify-between gap-x-4 gap-y-2`}>
        <Tabs
          className="order-last sm:order-first"
          variant="folder"
          items={STAFF_STATUSES.map((key) => ({ key, label: content.tabs[key] }))}
          selected={status}
          onSelect={selectTab}
          label={content.tabs.label}
          idPrefix={TAB_ID_PREFIX}
        />
        {hasFilters && <Button size="sm" variant="secondary" className="mb-2 ml-auto" onClick={clearFilters}>{content.clearFilters}</Button>}
      </div>
      <div role="tabpanel" id={panelIds.panel} aria-labelledby={panelIds.tab}>
      {invitationsTab ? (
        staffInvitations.status === 'loading' ? (
          <div className="rounded-xl rounded-tl-none border border-beige bg-white px-6 py-14">
            <PageLoading />
          </div>
        ) : staffInvitations.status === 'failed' || visibleInvitations.length === 0 ? (
          <div className="flex flex-col items-center rounded-xl rounded-tl-none border border-beige bg-white px-6 py-14 text-center">
            <span aria-hidden="true" className="inline-flex size-12 items-center justify-center rounded-lg bg-beige text-maroon">
              <Users className="size-6" strokeWidth={1.75} />
            </span>
            <p role="status" className="mt-4 text-text-gray">
              {staffInvitations.status === 'failed' ? invitationText.loadFailed : invitationText.empty}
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
                  {visibleInvitations.map(({ user, invitation }) => {
                    const state = invitationStatus(invitation, now)
                    return (
                      <tr key={user.id}>
                        <th scope="row" className={tableStyles.rowHeader}>
                          <span className="flex items-center gap-3">
                            <UserAvatar user={user} />
                            {user.name}
                          </span>
                        </th>
                        <td className={`${tableStyles.cell} text-text-gray`}>{copyEmail(user)}</td>
                        <td className={tableStyles.cell}>{invitationBadge(state)}</td>
                        <td className={`${tableStyles.cell} text-text-gray whitespace-nowrap`}>
                          <time dateTime={invitation.sentAt}>{formatDateTime(invitation.sentAt)}</time>
                        </td>
                        <td className={tableStyles.cell}>{invitationActions(user, state === 'expired')}</td>
                      </tr>
                    )
                  })}
                </tbody>
              </table>
            </div>

            {/* Stacked cards — below md */}
            <ul aria-label={invitationText.tableLabel} className={tableStyles.cards}>
              {visibleInvitations.map(({ user, invitation }) => {
                const state = invitationStatus(invitation, now)
                return (
                  <li key={user.id} className="flex gap-3 p-4">
                    <UserAvatar user={user} />
                    <div className="min-w-0 flex-1">
                      <p className="text-sm font-medium break-words text-maroon">{user.name}</p>
                      <dl className="mt-1 grid grid-cols-[auto_minmax(0,1fr)] gap-x-2 gap-y-0.5 text-sm">
                        <dt className="text-text-gray">{invitationText.columns.email}</dt>
                        <dd className="text-maroon">{copyEmail(user)}</dd>
                        <dt className="text-text-gray">{invitationText.columns.sentDate}</dt>
                        <dd className="text-maroon"><time dateTime={invitation.sentAt}>{formatDateTime(invitation.sentAt)}</time></dd>
                      </dl>
                      <div className="mt-2">{invitationBadge(state)}</div>
                      <div className="mt-3 flex justify-end">{invitationActions(user, state === 'expired')}</div>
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
            <Users className="size-6" strokeWidth={1.75} />
          </span>
          {/* Announced when switching tabs or searching leaves nothing to show */}
          <p role="status" className="mt-4 text-text-gray">{deactivatedTab ? content.emptyDeactivated : content.empty}</p>
        </div>
      ) : (
        <div className={`${tableStyles.frame} rounded-tl-none`}>
          {/* Table — md and up */}
          <div className={tableStyles.wide}>
            {/* The first heading's corner is square, under the tabs. */}
            <table aria-label={content.tableLabel} className={`${tableStyles.table} [&_thead_th:first-child]:rounded-tl-none`}>
              {/* The action columns are as wide as on Divisions and Departments (6rem each). */}
              <colgroup><col /><col /><col /><col /><col className={tableStyles.actionCol} /><col className={tableStyles.actionCol} /><col className={tableStyles.actionCol} /></colgroup>
              {/* The admin sidebar's maroon, off-white text (about 16:1). The colour is on the cells, so the
                  last keeps the table's rounded top corner. */}
              <thead className={tableStyles.head}>
                <tr>
                  <th scope="col" className={tableStyles.headCell}>{content.columns.name}</th>
                  <th scope="col" className={tableStyles.headCell}>{content.columns.division}</th>
                  <th scope="col" className={tableStyles.headCell}>{content.columns.department}</th>
                  <th scope="col" className={tableStyles.headCell}>{content.columns.permissions}</th>
                  {/* One column per action, each heading centred above its button, as on Divisions and Departments. */}
                  <th scope="col" className={tableStyles.actionHead}>{content.columns.preview}</th>
                  <th scope="col" className={tableStyles.actionHead}>{content.columns.edit}</th>
                  <th scope="col" className={tableStyles.actionHead}>{deactivatedTab ? content.columns.reactivate : content.columns.delete}</th>
                </tr>
              </thead>
              <tbody className={tableStyles.body}>
                {visible.map((user) => (
                  <tr key={user.id}>
                    <th scope="row" className={tableStyles.rowHeader}>
                      <span className="flex items-center gap-3">
                        <UserAvatar user={user} />
                        {user.name}
                      </span>
                    </th>
                    <td className={`${tableStyles.cell} text-text-gray`}>{divisionText(user)}</td>
                    <td className={`${tableStyles.cell} text-text-gray`}>{getDepartment(user.departmentId)?.name ?? content.none}</td>
                    <td className={tableStyles.cell}>
                      <PermissionBadges user={user} />
                    </td>
                    {(['preview', 'edit', 'action'] as const).map((action) => (
                      <td key={action} className={tableStyles.actionCell}>{actionButtons(user)[action]}</td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          {/* Stacked cards — below md */}
          <ul aria-label={content.tableLabel} className={tableStyles.cards}>
            {visible.map((user) => (
              <li key={user.id} className="flex gap-3 p-4">
                <UserAvatar user={user} />
                <div className="min-w-0 flex-1">
                  <p className="text-sm font-medium break-words text-maroon">{user.name}</p>
                  <dl className="mt-1 grid grid-cols-[auto_minmax(0,1fr)] gap-x-2 gap-y-0.5 text-sm">
                    <dt className="text-text-gray">{content.columns.division}</dt>
                    <dd className="text-maroon">{divisionText(user)}</dd>
                    <dt className="text-text-gray">{content.columns.department}</dt>
                    <dd className="text-maroon">{getDepartment(user.departmentId)?.name ?? content.none}</dd>
                  </dl>
                  <PermissionBadges user={user} className="mt-2" />
                  <div className="mt-3 flex justify-end">{actions(user)}</div>
                </div>
              </li>
            ))}
          </ul>
        </div>
      )}
      </div>
      {previewing && (
        <InvitationPreview
          user={previewing}
          divisionName={divisionLabel(getDepartment(previewing.departmentId)) || undefined}
          departmentName={getDepartment(previewing.departmentId)?.name}
          onClose={() => setPreviewing(undefined)}
        />
      )}
    </>
  )
}
