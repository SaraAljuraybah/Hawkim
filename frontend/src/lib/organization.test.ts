import { describe, expect, it } from 'vitest'
import type { Permission } from '../data/mock/types'
import type { OrganizationEmployee, OrganizationHierarchy } from '../services/organization'
import { departmentFilterGroups, filterDepartmentsFrom, filterSelection, organizationFilterData, isFiltering, matchesDivisionDepartmentFilter, overflows, matchesRoles, matchesSearch, ORGANIZATION_SORTS, organizationRows, organizationSortGroup, OTHERS_FILTER, type OrganizationFilters, type OrganizationSort } from './organization'

const person = (id: string, name: string, permissions: Permission[] = [], email = `${id}@test.invalid`): OrganizationEmployee =>
  ({ id, name, initials: 'XX', email, permissions })
const sara = person('sara', 'Sara Ahmed', ['author'])
const noura = person('noura', 'Noura Alqahtani', ['author', 'reviewer'])
const huda = person('huda', 'Huda Alotaibi', ['reviewer'])
const reem = person('reem', 'Reem Saleh', ['approver'])
const lama = person('lama', 'Lama Fahad')

const hierarchy: OrganizationHierarchy = {
  organization: null,
  divisions: [
    { id: 'ops', name: 'Operations', email: 'ops-team@test.invalid' },
    { id: 'qual', name: 'Quality Division', email: null },
    { id: 'empty', name: 'Empty Division' },
  ],
  departments: [
    { id: 'pv', name: 'Pharmacovigilance', divisionId: 'ops', email: 'pv@test.invalid', employees: [sara, noura] },
    { id: 'reg', name: 'Regulatory Affairs', divisionId: 'ops', email: null, employees: [huda] },
    { id: 'qa', name: 'Quality Assurance', divisionId: 'qual', employees: [reem, lama] },
  ],
}
const none: OrganizationFilters = { query: '', divisions: [], departments: [], roles: [] }
const rows = (filters: Partial<OrganizationFilters> = {}, sort?: Parameters<typeof organizationRows>[2]) => organizationRows(hierarchy, { ...none, ...filters }, sort)
/** division id → { open, departments: department id → { open, staff ids } } */
const shape = (filters: Partial<OrganizationFilters> = {}) => Object.fromEntries(rows(filters).map((row) => [row.id, {
  open: row.autoOpen,
  departments: Object.fromEntries(row.departments.map((d) => [d.department.id, { open: d.autoOpen, staff: d.staff.map((s) => s.id) }])),
}]))

describe('search and role matching', () => {
  it('searches the name or the email, ignoring case and surrounding spaces', () => {
    expect(matchesSearch(sara, '  AHMED ')).toBe(true)
    expect(matchesSearch(sara, 'sara@test')).toBe(true)
    expect(matchesSearch({ name: 'A', email: null }, 'x')).toBe(false)
    expect(matchesSearch(sara, '')).toBe(true)
  })
  it('matches ANY selected role; "Others" means no Author, Reviewer or Approver role', () => {
    expect(matchesRoles(noura, ['reviewer'])).toBe(true)
    expect(matchesRoles(sara, ['reviewer', 'approver'])).toBe(false)
    expect(matchesRoles(lama, [OTHERS_FILTER])).toBe(true)
    expect(matchesRoles(reem, [OTHERS_FILTER])).toBe(false)
    expect(matchesRoles(reem, [])).toBe(true)
  })
  it('counts only a non-blank search or a selection as filtering', () => {
    expect(isFiltering(none)).toBe(false)
    expect(isFiltering({ ...none, query: '   ' })).toBe(false)
    expect(isFiltering({ ...none, roles: ['author'] })).toBe(true)
    expect(isFiltering({ ...none, departments: ['qa'] })).toBe(true)
  })
})

describe('organization rows', () => {
  it('lists every division (by name, A to Z), with everything and nothing opened', () => {
    const all = rows()
    expect(all.map((row) => row.id)).toEqual(['empty', 'ops', 'qual'])
    expect(all.every((row) => !row.autoOpen && row.departments.every((d) => !d.autoOpen))).toBe(true)
    const ops = all.find((row) => row.id === 'ops')!
    expect(ops.departmentCount).toBe(2)
    expect(ops.email).toBe('ops-team@test.invalid')
    expect(all.find((row) => row.id === 'empty')!.email).toBeNull()
  })
  it('has no "Unassigned departments" group: every department is in a division (20261124120000)', () => {
    const data = { ...hierarchy, departments: [...hierarchy.departments, { id: 'legacy', name: 'Legacy Unit', divisionId: null, employees: [] }] }
    const all = organizationRows(data, none)
    expect(all.map((row) => row.id)).toEqual(['empty', 'ops', 'qual'])
    expect(all.flatMap((row) => row.departments.map((d) => d.department.id))).not.toContain('legacy')
  })
  it('staff match: shows only that person, with their department and division opened', () => {
    expect(shape({ query: 'huda' })).toEqual({ ops: { open: true, departments: { reg: { open: true, staff: ['huda'] } } } })
    expect(shape({ query: 'noura@test' })).toEqual({ ops: { open: true, departments: { pv: { open: true, staff: ['noura'] } } } })
  })
  it('department match: shows it, closed, with all its staff, under its opened division', () => {
    expect(shape({ query: 'regulatory' })).toEqual({ ops: { open: true, departments: { reg: { open: false, staff: ['huda'] } } } })
    expect(shape({ query: 'pv@test' })).toEqual({ ops: { open: true, departments: { pv: { open: false, staff: ['sara', 'noura'] } } } })
  })
  it('division match: shows it, closed, with all its departments and staff', () => {
    expect(shape({ query: 'ops-team' })).toEqual({ ops: { open: false, departments: {
      pv: { open: false, staff: ['sara', 'noura'] }, reg: { open: false, staff: ['huda'] } } } })
  })
  it('a matching division also opens down to matching rows inside it', () => {
    // "quality" matches the division and its department: the division opens, the department stays closed.
    expect(shape({ query: 'quality' })).toEqual({ qual: { open: true, departments: { qa: { open: false, staff: ['reem', 'lama'] } } } })
  })
  it('role filter: only staff with a selected role, opened down to them', () => {
    expect(shape({ roles: ['reviewer'] })).toEqual({ ops: { open: true, departments: {
      pv: { open: true, staff: ['noura'] }, reg: { open: true, staff: ['huda'] } } } })
    expect(shape({ roles: [OTHERS_FILTER] })).toEqual({ qual: { open: true, departments: { qa: { open: true, staff: ['lama'] } } } })
  })
  it('combines the role filter with the search', () => {
    expect(shape({ query: 'operations', roles: ['author'] })).toEqual({ ops: { open: true, departments: { pv: { open: true, staff: ['sara', 'noura'] } } } })
    expect(shape({ query: 'sara', roles: ['reviewer'] })).toEqual({})
  })
  it('division filter: only the selected divisions, closed', () => {
    expect(shape({ divisions: ['empty', 'qual'] })).toEqual({
      qual: { open: false, departments: { qa: { open: false, staff: ['reem', 'lama'] } } },
      empty: { open: false, departments: {} },
    })
    expect(shape({ divisions: ['qual'], query: 'huda' })).toEqual({})
  })
  it('department filter: only the selected departments, closed, under their opened division', () => {
    expect(shape({ departments: ['reg'] })).toEqual({ ops: { open: true, departments: { reg: { open: false, staff: ['huda'] } } } })
  })
  it('department filter narrows only its own division; other selected divisions keep all departments (Rule 1)', () => {
    expect(shape({ divisions: ['ops', 'qual'], departments: ['pv'] })).toEqual({
      ops: { open: true, departments: { pv: { open: false, staff: ['sara', 'noura'] } } },
      qual: { open: false, departments: { qa: { open: false, staff: ['reem', 'lama'] } } },
    })
  })
  it('combines the department filter with search and roles', () => {
    expect(shape({ departments: ['pv'], query: 'noura' })).toEqual({ ops: { open: true, departments: { pv: { open: true, staff: ['noura'] } } } })
    expect(shape({ departments: ['pv'], roles: ['reviewer'] })).toEqual({ ops: { open: true, departments: { pv: { open: true, staff: ['noura'] } } } })
    expect(shape({ departments: ['pv'], query: 'huda' })).toEqual({})
    expect(shape({ departments: ['pv'], roles: ['approver'] })).toEqual({})
  })
  it('keeps the totals whatever is filtered', () => {
    expect(rows({ query: 'huda' })[0].departmentCount).toBe(2)
    expect(rows({ query: 'huda' })[0].departments[0].department.employees).toHaveLength(1)
  })
})

describe('sort', () => {
  // Default order: Gamma, Alpha, Beta. Alpha's departments: Zeta (1 staff), Eta (2), Mu (1).
  const sortable: OrganizationHierarchy = {
    organization: null,
    divisions: [{ id: 'g', name: 'Gamma' }, { id: 'a', name: 'Alpha' }, { id: 'b', name: 'Beta' }],
    departments: [
      { id: 'zeta', name: 'Zeta', divisionId: 'a', employees: [sara] },
      { id: 'eta', name: 'Eta', divisionId: 'a', employees: [noura, huda] },
      { id: 'mu', name: 'Mu', divisionId: 'a', employees: [reem] },
      { id: 'kappa', name: 'Kappa', divisionId: 'b', employees: [] },
      { id: 'iota', name: 'Iota', divisionId: 'g', employees: [] },
    ],
  }
  const sorted = (sort: OrganizationSort) => organizationRows(sortable, none, sort)
  const divisionOrder = (sort: OrganizationSort) => sorted(sort).map((row) => row.id)
  const departmentOrder = (sort: OrganizationSort, divisionId: string) =>
    sorted(sort).find((row) => row.id === divisionId)!.departments.map((row) => row.department.id)

  it('lists division name (the default is its A to Z) and departments, department name and staff, each both ways in its group', () => {
    expect(ORGANIZATION_SORTS).toEqual([
      'default', 'division-name-desc',
      'division-departments-desc', 'division-departments-asc',
      'department-name-asc', 'department-name-desc',
      'department-staff-desc', 'department-staff-asc',
    ])
    expect(ORGANIZATION_SORTS.map(organizationSortGroup)).toEqual([
      'division-name', 'division-name', 'division-departments', 'division-departments',
      'department-name', 'department-name', 'department-staff', 'department-staff',
    ])
  })
  it('by default, orders the divisions by name, A to Z, each with its departments A to Z (whatever the loaded order)', () => {
    expect(divisionOrder('default')).toEqual(['a', 'b', 'g'])
    expect(departmentOrder('default', 'a')).toEqual(['eta', 'mu', 'zeta'])
  })
  it('orders the divisions by name, Z to A, their departments staying A to Z', () => {
    expect(divisionOrder('division-name-desc')).toEqual(['g', 'b', 'a'])
    expect(departmentOrder('division-name-desc', 'a')).toEqual(['eta', 'mu', 'zeta'])
  })
  it('orders the divisions by number of departments, most first, ties by name', () => {
    // Beta and Gamma both have one department: Beta first, by name (although Gamma is loaded first).
    expect(divisionOrder('division-departments-desc')).toEqual(['a', 'b', 'g'])
  })
  it('orders the divisions by number of departments, fewest first, ties still by name A to Z', () => {
    // Beta and Gamma (one each) before Alpha (three); Beta before Gamma by name.
    expect(divisionOrder('division-departments-asc')).toEqual(['b', 'g', 'a'])
  })
  it('orders the departments inside each division by name, the divisions staying A to Z', () => {
    expect(divisionOrder('department-name-asc')).toEqual(['a', 'b', 'g'])
    expect(departmentOrder('department-name-asc', 'a')).toEqual(['eta', 'mu', 'zeta'])
    expect(divisionOrder('department-name-desc')).toEqual(['a', 'b', 'g'])
    expect(departmentOrder('department-name-desc', 'a')).toEqual(['zeta', 'mu', 'eta'])
  })
  it('orders the departments inside each division by number of staff, most first, ties by name', () => {
    expect(divisionOrder('department-staff-desc')).toEqual(['a', 'b', 'g'])
    // Mu and Zeta both have one person: Mu first, by name (although Zeta is loaded first).
    expect(departmentOrder('department-staff-desc', 'a')).toEqual(['eta', 'mu', 'zeta'])
  })
  it('orders the departments inside each division by number of staff, fewest first, ties still by name A to Z', () => {
    expect(divisionOrder('department-staff-asc')).toEqual(['a', 'b', 'g'])
    // Mu and Zeta (one each) before Eta (two); Mu before Zeta by name.
    expect(departmentOrder('department-staff-asc', 'a')).toEqual(['mu', 'zeta', 'eta'])
  })
  it('keeps the staff inside a department in their order', () => {
    for (const sort of ORGANIZATION_SORTS) {
      const eta = sorted(sort).find((row) => row.id === 'a')!.departments.find((row) => row.department.id === 'eta')!
      expect(eta.staff.map((person) => person.id)).toEqual(['noura', 'huda'])
    }
  })
  it('falls back to the id when names are the same', () => {
    const twins: OrganizationHierarchy = { organization: null, divisions: [{ id: 'd2', name: 'Same' }, { id: 'd1', name: 'same' }], departments: [] }
    expect(organizationRows(twins, none, 'default').map((row) => row.id)).toEqual(['d1', 'd2'])
    expect(organizationRows(twins, none, 'division-departments-desc').map((row) => row.id)).toEqual(['d1', 'd2'])
  })
})

describe('department filter chips', () => {
  it('groups departments by division A to Z, skipping empty divisions', () => {
    expect(departmentFilterGroups(hierarchy, []).map((group) => [group.id, group.label, group.options.map((option) => option.label)])).toEqual([
      ['ops', 'Operations', ['Pharmacovigilance', 'Regulatory Affairs']],
      ['qual', 'Quality Division', ['Quality Assurance']],
    ])
  })
  it('offers only the departments of the selected divisions', () => {
    expect(departmentFilterGroups(hierarchy, ['qual']).map((group) => group.id)).toEqual(['qual'])
  })
})

describe('staff scroll box', () => {
  it('is scrollable only when its content is taller than the box', () => {
    expect(overflows(600, 360)).toBe(true)
    expect(overflows(360, 360)).toBe(false)
    expect(overflows(361, 360)).toBe(false)
    expect(overflows(200, 200)).toBe(false)
  })
})

describe('Division and Department filter together (Rule 1, the admin SOP Directory)', () => {
  const group: Record<string, string> = { pv: 'ops', reg: 'ops', qa: 'qual' }
  const match = (department: string, divisions: string[], departments: string[]) =>
    matchesDivisionDepartmentFilter(department, divisions, departments, (id) => group[id] ?? '')
  it('matches everything when nothing is selected', () => {
    for (const department of ['pv', 'qa']) expect(match(department, [], [])).toBe(true)
  })
  it('keeps every department of a selected division without selected departments', () => {
    expect(match('pv', ['ops'], [])).toBe(true)
    expect(match('reg', ['ops'], [])).toBe(true)
    expect(match('qa', ['ops'], [])).toBe(false)
  })
  it('narrows only the division whose departments are selected', () => {
    expect(match('pv', ['ops', 'qual'], ['pv'])).toBe(true)
    expect(match('reg', ['ops', 'qual'], ['pv'])).toBe(false)
    expect(match('qa', ['ops', 'qual'], ['pv'])).toBe(true)
  })
  it('shows selected departments without their division selected', () => {
    expect(match('reg', [], ['reg'])).toBe(true)
    expect(match('pv', [], ['reg'])).toBe(false)
  })
})

describe('Organizational Structure keeps its Department chips', () => {
  it('gives the same groups from its hierarchy as before (the widened input type)', () => {
    expect(departmentFilterGroups(hierarchy, ['ops']).map((g) => [g.id, g.options.map((o) => o.value)])).toEqual([['ops', ['pv', 'reg']]])
    expect(departmentFilterGroups(hierarchy, []).map((g) => g.id)).toEqual(['ops', 'qual'])
  })
})

describe('the whole-organization filter (Staff, and the System Admin\'s SOP Directory)', () => {
  const divisions = [{ id: 'quality', name: 'Quality' }, { id: 'test', name: 'test' }]
  const departments = [
    { id: 'qa', name: 'Quality Assurance', divisionId: 'quality' },
    { id: 'old', name: 'Old', divisionId: 'quality', removedAt: '2026-11-01T00:00:00Z' },
  ]

  it('offers every active division, those with no departments yet included, and the active departments', () => {
    const data = organizationFilterData(divisions, departments)
    expect(data.divisions).toEqual(divisions)
    expect(data.departments).toEqual([{ id: 'qa', name: 'Quality Assurance', divisionId: 'quality' }])
    const { divisionChoices } = filterSelection(data, [], [])
    expect(divisionChoices.map((choice) => choice.label)).toEqual(['Quality', 'test'])
  })

  it('keeps an empty division selected, with no Department chips under it (so the list shows "no results")', () => {
    const selection = filterSelection(organizationFilterData(divisions, departments), ['test'], [])
    expect(selection.divisions).toEqual(['test'])
    expect(selection.groups).toEqual([])
  })

  it('differs from the departments-only filter, which leaves empty divisions out (the non-admin SOP Directory)', () => {
    expect(filterDepartmentsFrom(departments.map((department) => ({ ...department, divisionName: 'Quality' }))).divisions).toEqual([{ id: 'quality', name: 'Quality' }])
  })
})

