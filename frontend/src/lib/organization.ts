import type { Permission, User } from '../data/mock/types'
import type { OrganizationDepartment, OrganizationEmployee, OrganizationHierarchy } from '../services/organization'

/*
 * Search, filters and sort for the Organizational Structure table (divisions → departments → staff).
 * Pure functions.
 */

/** "Others": staff with none of the roles the filter lists (Author, Reviewer, Approver). */
export const OTHERS_FILTER = 'others'
export type RoleFilter = Extract<Permission, 'author' | 'reviewer' | 'approver'> | typeof OTHERS_FILTER
/** The Role filter's chips, in order. */
export const ROLE_FILTERS: RoleFilter[] = ['author', 'reviewer', 'approver', OTHERS_FILTER]

const FILTER_ROLES: Permission[] = ['author', 'reviewer', 'approver']

/**
 * The Sort options; 'default' is the divisions by name A to Z, each with its departments A to Z (listed as
 * Division name, A to Z). 'division-…' orders the division rows (their departments stay A to Z); 'department-…'
 * orders the departments inside each division (the divisions stay A to Z; the staff inside a department keep
 * their order). Names A to Z or Z to A; counts high to low ('-desc') or low to high ('-asc'); ties go by name
 * A to Z, then id.
 */
export const ORGANIZATION_SORTS = [
  'default', 'division-name-desc',
  'division-departments-desc', 'division-departments-asc',
  'department-name-asc', 'department-name-desc',
  'department-staff-desc', 'department-staff-asc',
] as const
export type OrganizationSort = (typeof ORGANIZATION_SORTS)[number]
/** The Sort menu's groups: what each sort orders by (e.g. 'division-departments': a division's departments). */
export type OrganizationSortGroup = 'division-name' | 'division-departments' | 'department-name' | 'department-staff'
/** The group each sort is listed under in the Sort menu; the default is under Division name (it is A to Z). */
export const organizationSortGroup = (sort: OrganizationSort): OrganizationSortGroup =>
  sort === 'default' ? 'division-name' : (sort.slice(0, sort.lastIndexOf('-')) as OrganizationSortGroup)

export interface OrganizationFilters {
  query: string
  /** Division ids (any of them); empty: every division. */
  divisions: string[]
  /**
   * Department ids (any of them); empty: every department. Narrows only the divisions they belong
   * to: another selected division keeps all its departments.
   */
  departments: string[]
  /** Roles (any of them); empty: every person. */
  roles: RoleFilter[]
}

export interface DepartmentRow {
  department: OrganizationDepartment
  /** The staff rows to show (all of them when not filtering). */
  staff: OrganizationEmployee[]
  /** Opened automatically while filtering, because staff inside it are results. */
  autoOpen: boolean
}

export interface DivisionRow {
  id: string
  name: string
  email: string | null
  /** The division's description (null when none). */
  description: string | null
  /** Every department in the division, whatever is filtered. */
  departmentCount: number
  departments: DepartmentRow[]
  /** Opened automatically while filtering, because something inside it is a result. */
  autoOpen: boolean
}

type Person = Pick<User, 'name' | 'permissions'>

/** Whether the person has ANY of the selected roles; nothing selected matches everyone. */
export function matchesRoles(person: Person, selected: RoleFilter[]): boolean {
  if (!selected.length) return true
  return selected.some((filter) => filter === OTHERS_FILTER
    ? !person.permissions.some((permission) => FILTER_ROLES.includes(permission))
    : person.permissions.includes(filter))
}

/** Whether a scroll box's content is taller than the box (allowing a pixel of rounding). */
export function overflows(scrollHeight: number, clientHeight: number): boolean {
  return scrollHeight - clientHeight > 1
}

/** Whether the name or email contains the search text (case-insensitive, surrounding spaces ignored). */
export function matchesSearch(item: { name: string; email?: string | null }, query: string): boolean {
  const text = query.trim().toLowerCase()
  return !text || item.name.toLowerCase().includes(text) || !!item.email?.toLowerCase().includes(text)
}

/** Whether any search text or filter is active. */
export function isFiltering(filters: OrganizationFilters): boolean {
  return !!filters.query.trim() || filters.divisions.length > 0 || filters.departments.length > 0 || filters.roles.length > 0
}

const byName = (a: { name: string; id: string }, b: { name: string; id: string }) =>
  a.name.localeCompare(b.name, undefined, { sensitivity: 'base' }) || a.id.localeCompare(b.id)

type DivisionCompare = (a: DivisionRow, b: DivisionRow) => number
type DepartmentCompare = (a: DepartmentRow, b: DepartmentRow) => number
const DIVISION_COMPARE: Record<Extract<OrganizationSort, `division-${string}`>, DivisionCompare> = {
  'division-name-desc': (a, b) => -byName(a, b),
  'division-departments-desc': (a, b) => b.departmentCount - a.departmentCount || byName(a, b),
  'division-departments-asc': (a, b) => a.departmentCount - b.departmentCount || byName(a, b),
}
const DEPARTMENT_COMPARE: Record<Extract<OrganizationSort, `department-${string}`>, DepartmentCompare> = {
  'department-name-asc': (a, b) => byName(a.department, b.department),
  'department-name-desc': (a, b) => -byName(a.department, b.department),
  'department-staff-desc': (a, b) => b.department.employees.length - a.department.employees.length || byName(a.department, b.department),
  'department-staff-asc': (a, b) => a.department.employees.length - b.department.employees.length || byName(a.department, b.department),
}

/**
 * Every order starts from the default (the divisions by name, A to Z, and each one's departments by name, A to Z);
 * a division sort then reorders the divisions, a department sort each division's departments.
 */
function sortRows(rows: DivisionRow[], sort: OrganizationSort): DivisionRow[] {
  const departmentsByName = DEPARTMENT_COMPARE['department-name-asc']
  const byDefault = [...rows].sort(byName).map((row) => ({ ...row, departments: [...row.departments].sort(departmentsByName) }))
  if (sort === 'default') return byDefault
  if (sort in DIVISION_COMPARE) return byDefault.sort(DIVISION_COMPARE[sort as keyof typeof DIVISION_COMPARE])
  const compare = DEPARTMENT_COMPARE[sort as keyof typeof DEPARTMENT_COMPARE]
  return byDefault.map((row) => ({ ...row, departments: [...row.departments].sort(compare) }))
}

/**
 * The table's rows. Not filtering: every division, every department (each is in a division:
 * 20261124120000) and every person, nothing opened. While filtering:
 *  - a row is shown when it matches the search, a row above it matches, or something inside it matches;
 *  - a row is opened automatically only when something inside it is a result;
 *  - the Role filter applies to staff: only staff with a selected role are shown, and only the
 *    departments and divisions that contain such staff;
 *  - the Division filter keeps only the selected divisions;
 *  - the Department filter keeps only the selected departments in their divisions, opened to show
 *    them; other selected divisions keep all their departments.
 */
export function organizationRows(hierarchy: OrganizationHierarchy, filters: OrganizationFilters, sort: OrganizationSort = 'default'): DivisionRow[] {
  const all = hierarchy.divisions.map((division) => ({
    id: division.id, name: division.name, email: division.email ?? null, description: division.description ?? null,
    departments: hierarchy.departments.filter((department) => department.divisionId === division.id),
  }))
  const filtering = isFiltering(filters)
  const query = filters.query.trim()
  const roles = filters.roles
  const selected = new Set(filters.divisions)
  const selectedDepartments = new Set(filters.departments)
  const rows: DivisionRow[] = []
  for (const group of all) {
    const base = { id: group.id, name: group.name, email: group.email, description: group.description, departmentCount: group.departments.length }
    if (!filtering) {
      rows.push({ ...base, autoOpen: false, departments: group.departments.map((department) => ({ department, staff: department.employees, autoOpen: false })) })
      continue
    }
    // Departments picked in this group: only they are shown, and the group opens to show them.
    const picked = group.departments.filter((department) => selectedDepartments.has(department.id))
    if ((selected.size || selectedDepartments.size) && !picked.length && !selected.has(group.id)) continue
    const divisionMatch = !!query && matchesSearch(group, query)
    const departments: (DepartmentRow & { hit: boolean })[] = []
    for (const department of picked.length ? picked : group.departments) {
      const departmentMatch = !!query && matchesSearch(department, query)
      const inherited = divisionMatch || departmentMatch
      const staff = department.employees.filter((person) => matchesRoles(person, roles) && (inherited || matchesSearch(person, query)))
      // Results inside: any staff shown because of the Role filter, or staff matching the search themselves.
      const autoOpen = staff.some((person) => roles.length > 0 || (!!query && matchesSearch(person, query)))
      const visible = roles.length ? staff.length > 0 : !query || inherited || staff.length > 0
      if (visible) departments.push({ department, staff, autoOpen, hit: departmentMatch || autoOpen })
    }
    const visible = roles.length ? departments.length > 0 : !query || divisionMatch || departments.length > 0
    if (!visible) continue
    rows.push({ ...base, autoOpen: picked.length > 0 || departments.some((row) => row.hit), departments: departments.map(({ department, staff, autoOpen }) => ({ department, staff, autoOpen })) })
  }
  return sortRows(rows, sort)
}

export interface DepartmentFilterGroup {
  id: string
  /** The division's name. */
  label: string
  options: { value: string; label: string }[]
}

/** What the Department filter's chips need: the divisions, and the departments with their division. */
export interface FilterDepartments {
  divisions: { id: string; name: string }[]
  departments: { id: string; name: string; divisionId?: string | null }[]
}

/**
 * The Department filter's chips, grouped by division (A to Z, departments A to Z). With divisions
 * selected, only those divisions' groups. Used by Organizational Structure and the admin SOP Directory.
 */
export function departmentFilterGroups(hierarchy: FilterDepartments, selectedDivisions: string[]): DepartmentFilterGroup[] {
  const options = (departments: FilterDepartments['departments']) => [...departments].sort(byName).map((department) => ({ value: department.id, label: department.name }))
  return [...hierarchy.divisions].sort(byName)
    .filter((division) => !selectedDivisions.length || selectedDivisions.includes(division.id))
    .map((division) => ({ id: division.id, label: division.name,
      options: options(hierarchy.departments.filter((department) => department.divisionId === division.id)) }))
    .filter((group) => group.options.length > 0)
}

/**
 * The Division and Department filters together (Rule 1), for a list of items in departments (the
 * admin SOP Directory). Nothing selected: everything matches. Otherwise the department's division
 * (from `groupOf`) must have departments selected, in which case only those departments match, or
 * else be a selected division; a selected division with no departments selected keeps all its departments.
 */
export function matchesDivisionDepartmentFilter(
  departmentId: string, divisions: string[], departments: string[], groupOf: (departmentId: string) => string,
): boolean {
  if (!divisions.length && !departments.length) return true
  const group = groupOf(departmentId)
  const picked = departments.filter((id) => groupOf(id) === group)
  if (picked.length) return picked.includes(departmentId)
  return divisions.includes(group)
}

/**
 * The Division and Department filter's data from the organization's active divisions and departments: every
 * active division, those with no departments yet included (choosing one shows the usual "no results" message),
 * and the active departments. Used by the filters that offer the whole organization (Staff, and the System
 * Admin's SOP Directory). Organizational Structure and Divisions and Departments read their own divisions, which
 * include the empty ones too.
 */
export function organizationFilterData(
  divisions: { id: string; name: string }[],
  departments: { id: string; name: string; divisionId?: string; removedAt?: string }[],
): FilterDepartments {
  return {
    divisions: divisions.map((division) => ({ id: division.id, name: division.name })),
    departments: departments.filter((department) => !department.removedAt)
      .map((department) => ({ id: department.id, name: department.name, divisionId: department.divisionId })),
  }
}

/**
 * The Division and Department filter's data from a list of departments: the active ones and their divisions
 * (a division shows only through its departments). For a filter limited to some departments, such as the SOP
 * Directory of someone who isn't the System Admin (only the departments they can access).
 */
export function filterDepartmentsFrom(
  departments: { id: string; name: string; divisionId?: string; divisionName?: string; removedAt?: string }[],
): FilterDepartments {
  const active = departments.filter((department) => !department.removedAt)
  const divisions = new Map<string, string>()
  for (const department of active) if (department.divisionId) divisions.set(department.divisionId, department.divisionName ?? department.divisionId)
  return {
    divisions: [...divisions].map(([id, name]) => ({ id, name })),
    departments: active.map((department) => ({ id: department.id, name: department.name, divisionId: department.divisionId })),
  }
}

/**
 * What the Filter shows and applies, from the ids in the URL: the Division chips (A to Z), the
 * Department chips grouped under the selected divisions (departmentFilterGroups), and the selections
 * without choices no longer offered (an old link, or a department outside the selected divisions).
 */
export function filterSelection(data: FilterDepartments, divisionIds: string[], departmentIds: string[]) {
  const divisionChoices = [...data.divisions].sort(byName).map((division) => ({ value: division.id, label: division.name }))
  const divisions = divisionIds.filter((id) => divisionChoices.some((option) => option.value === id))
  const groups = departmentFilterGroups(data, divisions)
  const departments = departmentIds.filter((id) => groups.some((group) => group.options.some((option) => option.value === id)))
  return { divisionChoices, divisions, groups, departments }
}

/** After the divisions change: the selected departments still offered under them (deselecting a division drops its departments). */
export function departmentsKept(data: FilterDepartments, divisions: string[], departments: string[]): string[] {
  const offered = new Set(departmentFilterGroups(data, divisions).flatMap((group) => group.options.map((option) => option.value)))
  return departments.filter((id) => offered.has(id))
}
