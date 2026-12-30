import { useEffect, useMemo, useState } from 'react'
import { OrganizationTable } from '../components/layout/OrganizationTable'
import { Button } from '../components/ui/Button'
import { FilterPopover } from '../components/ui/FilterPopover'
import { LIST_TOOLBAR } from '../components/ui/toolbar'
import { filtersEn } from '../content/filters.en'
import { SelectField } from '../components/ui/SelectField'
import { TextField } from '../components/ui/TextField'
import { adminEn } from '../content/admin.en'
import { organizationEn as content } from '../content/organization.en'
import { usersEn } from '../content/users.en'
import { useDocumentTitle } from '../hooks/useDocumentTitle'
import { useOrganizationName } from '../hooks/useOrganizationName'
import { departmentFilterGroups, isFiltering, ORGANIZATION_SORTS, organizationRows, organizationSortGroup, OTHERS_FILTER, ROLE_FILTERS, type OrganizationSort, type RoleFilter } from '../lib/organization'
import { fetchOrganization, type OrganizationHierarchy } from '../services/organization'
import { ORGANIZATION_CHANGED, organizationEvents } from '../services/organizationAdmin'
import { ORGANIZATION_RELOAD_MS, useDepartments } from '../state/departmentsContext'
import { useCurrentUser } from '../state/sessionContext'

/** The page's heading: "{name} Structure", or "Organizational Structure" without a (non-blank) name. */
function organizationHeading(name: string | null | undefined): string {
  const trimmed = name?.trim()
  return trimmed ? content.titleFor(trimmed) : content.title
}

export type OrganizationLoadState = { status: 'loading' } | { status: 'error' } | { status: 'ready'; hierarchy: OrganizationHierarchy }

const roleOptions = ROLE_FILTERS.map((role) => ({ value: role, label: role === OTHERS_FILTER ? filtersEn.permission.others : usersEn.permissions[role] }))

/** The search, Filter and Sort toolbar and the table (view only). */
export function OrganizationStructure({ hierarchy }: { hierarchy: OrganizationHierarchy }) {
  const [query, setQuery] = useState('')
  const [divisionFilter, setDivisionFilter] = useState<string[]>([])
  const [departmentFilter, setDepartmentFilter] = useState<string[]>([])
  const [roles, setRoles] = useState<RoleFilter[]>([])
  const [sort, setSort] = useState<OrganizationSort>('default')
  // A department's description for its details pop-up (loaded for every signed-in user).
  const { getDepartment } = useDepartments()
  // Options come from the loaded divisions, A to Z. A selected division that no longer exists is dropped.
  const divisionOptions = useMemo(() => [...hierarchy.divisions]
    .sort((a, b) => a.name.localeCompare(b.name, undefined, { sensitivity: 'base' }) || a.id.localeCompare(b.id))
    .map((division) => ({ value: division.id, label: division.name })), [hierarchy])
  const divisions = divisionFilter.filter((id) => divisionOptions.some((option) => option.value === id))
  // Department chips follow the selected divisions; a selected department no longer offered is dropped.
  const departmentGroups = departmentFilterGroups(hierarchy, divisions)
  const departments = departmentFilter.filter((id) => departmentGroups.some((group) => group.options.some((option) => option.value === id)))
  // Deselecting a division also deselects its departments.
  const changeDivisions = (next: string[]) => {
    const offered = departmentFilterGroups(hierarchy, next).flatMap((group) => group.options.map((option) => option.value))
    setDivisionFilter(next)
    setDepartmentFilter(departments.filter((id) => offered.includes(id)))
  }
  const filters = { query, divisions, departments, roles }
  const filtering = isFiltering(filters)
  const rows = organizationRows(hierarchy, filters, sort)
  return (
    <>
      {/* Search | Filter | Sort, the same row as on every list page; from lg the Filter panel lines up with its right edge. */}
      <div className={`mt-6 ${LIST_TOOLBAR}`}>
        <TextField className="min-w-0" name="organizationSearch" type="search" label={content.search} placeholder={content.searchPlaceholder}
          autoComplete="off" value={query} onChange={(event) => setQuery(event.target.value)} />
        <FilterPopover className="relative min-w-0 lg:static" label={filtersEn.label} allLabel={filtersEn.all} title={filtersEn.title} clearLabel={filtersEn.clearAll}
          sections={[
            { id: 'division', legend: filtersEn.division.legend, options: divisionOptions, value: divisions, onChange: changeDivisions,
              emptyText: filtersEn.division.empty, summary: filtersEn.division.count, scrollable: true },
            { id: 'department', legend: filtersEn.department.legend, value: departments, onChange: setDepartmentFilter,
              emptyText: filtersEn.department.empty, summary: filtersEn.department.count, scrollable: true,
              groups: departmentGroups },
            { id: 'role', legend: content.roleFilter, options: roleOptions, value: roles, onChange: (next) => setRoles(next as RoleFilter[]), emptyText: '', summary: content.roleCount },
          ]} />
        <SelectField className="min-w-0" name="organizationSort" label={content.sort} value={sort}
          options={ORGANIZATION_SORTS.map((value) => ({ value, label: content.sortOptions[value], group: content.sortGroups[organizationSortGroup(value)] }))}
          onChange={(event) => setSort(event.target.value as OrganizationSort)} />
      </div>
      <OrganizationTable rows={rows} filtering={filtering} filterKey={JSON.stringify([query.trim().toLowerCase(), [...divisions].sort(), [...departments].sort(), [...roles].sort()])}
        departmentDescription={(id) => getDepartment(id)?.description} />
    </>
  )
}

export function OrganizationContent({ state, reload }: { state: OrganizationLoadState; reload: () => void }) {
  if (state.status === 'loading') return (
    <div role="status" aria-label={content.loading} className="mt-6 space-y-4 motion-safe:animate-pulse">
      <span className="sr-only">{content.loading}</span>
      <div className="h-11 w-full rounded-lg bg-beige" />
      <div className="overflow-hidden rounded-xl border border-beige bg-white">
        <div className="h-12 bg-beige" />
        {[0, 1, 2, 3].map((key) => <div key={key} className="h-16 border-t border-beige" />)}
      </div>
    </div>
  )
  if (state.status === 'error') return (
    <div role="alert" className="mt-8 rounded-xl border border-beige bg-white p-6">
      <p className="mb-4 text-text-gray">{content.error}</p>
      <Button variant="secondary" onClick={reload}>{content.retry}</Button>
    </div>
  )
  return <OrganizationStructure hierarchy={state.hierarchy} />
}

/**
 * Organizational Structure, the same page for every signed-in user: in the employee app
 * ("/organizational-structure") and in the admin portal (`admin`, only the tab title differs).
 * The heading (and tab title) is "{organization name} Structure", from the same name as the top bar
 * (get_organization_name, readable by every active user); "Organizational Structure" while it loads
 * or when there is none. The structure is read again, without a loading screen, after a division or department is
 * saved in this tab, on window focus and every 30 seconds (as the shared departments store), so a division added,
 * renamed or deleted shows without a page reload; a failed read keeps what is shown.
 */
export function OrganizationalStructurePage({ admin = false }: { admin?: boolean }) {
  const organization = useOrganizationName()
  const heading = organizationHeading(organization.status === 'ready' ? organization.name : null)
  useDocumentTitle(admin ? adminEn.pageTitle.replace('{page}', heading) : content.pageTitle(heading))
  const user = useCurrentUser()
  const [attempt, setAttempt] = useState(0)
  const [loaded, setLoaded] = useState<{ userId: string; attempt: number; state: OrganizationLoadState } | null>(null)
  const state: OrganizationLoadState = loaded?.userId === user.id && loaded.attempt === attempt ? loaded.state : { status: 'loading' }
  const reload = () => setAttempt((value) => value + 1)
  useEffect(() => {
    let active = true
    fetchOrganization().then(
      (hierarchy) => { if (active) setLoaded({ userId: user.id, attempt, state: { status: 'ready', hierarchy } }) },
      () => { if (active) setLoaded({ userId: user.id, attempt, state: { status: 'error' } }) },
    )
    return () => { active = false }
  }, [user.id, attempt])
  useEffect(() => {
    let current = 0
    const refresh = () => {
      const request = ++current
      fetchOrganization().then(
        (hierarchy) => { if (request === current) setLoaded({ userId: user.id, attempt, state: { status: 'ready', hierarchy } }) },
        () => { /* the next save, focus or timer reads it again */ },
      )
    }
    organizationEvents.addEventListener(ORGANIZATION_CHANGED, refresh)
    window.addEventListener('focus', refresh)
    const timer = window.setInterval(refresh, ORGANIZATION_RELOAD_MS)
    return () => {
      ++current
      organizationEvents.removeEventListener(ORGANIZATION_CHANGED, refresh)
      window.removeEventListener('focus', refresh)
      window.clearInterval(timer)
    }
  }, [user.id, attempt])
  return (
    <div className="min-w-0">
      <h1 className="text-2xl tracking-tight break-words sm:text-3xl">{heading}</h1>
      <p className="mt-2 text-text-gray">{content.subtitle}</p>
      <OrganizationContent state={state} reload={reload} />
    </div>
  )
}
