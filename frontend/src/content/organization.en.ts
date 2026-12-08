import type { OrganizationContent } from './types'

export const organizationEn: OrganizationContent = {
  pageTitle: (heading) => `${heading} | Hawkim`,
  title: 'Organizational Structure',
  titleFor: (organization) => `${organization} Structure`,
  subtitle: "View the organization's divisions, departments and staff, and browse their information.",
  retry: 'Retry',
  loading: 'Loading organizational structure…',
  error: 'The organizational structure could not be loaded. Please try again.',
  empty: 'No divisions or departments have been configured yet.',
  noMatches: 'No divisions, departments or staff match your search and filters.',
  name: 'Name',
  email: 'Email',
  noEmail: 'No email',
  departmentCount: (count) => `Departments (${count})`,
  staffCount: (count) => `Staff (${count})`,
  noStaff: 'No staff in this department',
  staffListLabel: (department) => `Staff of ${department}`,
  noDepartments: 'No departments in this division',
  rolesLabel: 'Permissions',
  copyEmail: (name) => `Copy email for ${name}`,
  copied: 'Copied',
  copyFailed: "Couldn't copy. Please copy the email manually.",
  search: 'Search',
  searchPlaceholder: 'Search divisions, departments or staff by name or email',
  roleFilter: 'Staff permission',
  roleCount: { one: '{count} permission', other: '{count} permissions' },
  sort: 'Sort',
  sortOptions: {
    // Listed under Division name: the default is the divisions (and their departments) A to Z.
    default: 'A to Z (default)', 'division-name-desc': 'Z to A',
    'division-departments-desc': 'High to low', 'division-departments-asc': 'Low to high',
    'department-name-asc': 'A to Z', 'department-name-desc': 'Z to A',
    'department-staff-desc': 'High to low', 'department-staff-asc': 'Low to high',
  },
  /** One level of groups only, so each says what it sorts. */
  sortGroups: {
    'division-name': 'Division name', 'division-departments': 'Division departments',
    'department-name': 'Department name', 'department-staff': 'Department staff',
  },
  profilePreview: {
    open: (name) => `View ${name}’s profile`,
    close: 'Close',
    email: 'Email',
    phone: 'Phone Number',
    position: 'Position',
    division: 'Division',
    department: 'Department',
    permission: 'Permission',
    notSet: 'Not set',
  },
  /** A division's name opens its details (the Divisions and Departments preview); its arrow shows its departments. */
  divisionPreview: {
    open: (name) => `View ${name} details`,
    toggle: (name) => `Show departments in ${name}`,
  },
  departmentPreview: {
    open: (name) => `View ${name} details`,
    toggle: (name) => `Show staff in ${name}`,
  },
}
