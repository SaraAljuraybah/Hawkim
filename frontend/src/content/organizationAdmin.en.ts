export const organizationAdminEn = {
  title: 'Divisions and Departments',
  subtitle: 'View and manage the divisions and departments within your organization.',
  /** The organization's name in the admin top bar (every admin page); only the Super Admin can edit it. */
  organizationName: {
    label: 'Organization',
    notSet: 'Organization name not set',
    edit: 'Edit organization name',
    dialogTitle: 'Edit Organization Name',
    field: 'Organization Name',
    required: 'Enter the organization name.',
    tooLong: 'Use 200 characters or fewer.',
    saved: 'Organization name saved.',
    forbidden: 'Only the Super Admin can change the organization name. Refresh the page.',
    invalid: 'Enter a name of 1 to 200 characters.',
    failed: 'Check your connection and try again.',
  },
  search: 'Search', searchPlaceholder: 'Search divisions or departments...',
  filterDivisions: 'Filter by Division',
  clearFilters: 'Clear Filters', filteredBy: 'Filtered by:', removeFilter: 'Remove {name} from the filter',
  // Above the table, as on Staff and Admins: the divisions shown (after search and filters).
  divisionCount: { one: '{count} division', other: '{count} divisions' },
  /**
   * The Sort field in the toolbar, as on Staff: one choice orders the divisions by their totals and each division's
   * departments by their own counts. Each option names its count and direction, so it reads clearly when closed.
   * The default (Division name, A to Z) says "(default)", as on every Sort list.
   */
  sort: {
    label: 'Sort',
    options: {
      default: 'A to Z (default)', 'division-desc': 'Z to A',
      'department-asc': 'A to Z', 'department-desc': 'Z to A',
      'staff-asc': 'Fewest staff first', 'staff-desc': 'Most staff first',
      'sops-asc': 'Fewest SOPs first', 'sops-desc': 'Most SOPs first',
    },
    groups: { division: 'Division name', department: 'Department name', staff: 'Number of Staff', sops: 'Number of SOPs' },
  },
  addDivision: 'Add Division', addDepartment: 'Add Department', departments: 'Departments',
  name: 'Name', users: 'Users', staff: 'Staff', sops: 'SOPs',
  /** Headings of the four action columns, above each row's buttons. */
  actionColumns: { add: 'Add Department', preview: 'Preview', edit: 'Edit', delete: 'Delete' }, position: 'Position', email: 'Email',
  description: 'Description', division: 'Division',
  selectDivision: 'Select a division',
  divisionNone: 'No division', saving: 'Saving…',
  divisionLinkUnavailable: 'The division in the link is no longer available. Select a division.',
  preview: 'Preview', edit: 'Edit', delete: 'Delete', save: 'Save', saveChanges: 'Save Changes', cancel: 'Cancel', close: 'Close',
  copy: 'Copy email', copyUserEmail: 'Copy {name}’s email', copied: 'Email copied', copyFailed: 'Could not copy email. Select and copy the address.',
  missingEmail: 'No email recorded.', emailPlaceholder: 'e.g. qa@example.com', descriptionCounter: '{count} / {max}', notProvided: 'Not provided.',
  previewName: 'Preview {name}',
  editDivision: 'Edit Division', empty: 'No divisions or departments match your search.',
  emptyFiltered: 'No divisions or departments match your search and filters.',
  emptyDepartments: 'No departments in this division.',
  divisionBlocked: 'This division can’t be deleted because it has departments.',
  departmentBlocked: 'This department can’t be deleted because it has employees.',
  departmentHasSopsBlocked: 'This department can’t be deleted because it has SOPs.',
  // Pharmacovigilance and Quality Assurance: every organization's default departments (20261120120000).
  defaultDepartmentBlocked: 'This is a default department and cannot be deleted.',
  defaultDepartmentName: 'The name of a default department cannot be changed.',
  departmentPendingCleanup: 'File cleanup for this department is still in progress. Use Retry file cleanup to finish it.',
  departmentUnavailable: 'This department is no longer available. Refresh the page to see the latest list.',
  deleteTitle: 'Delete {name}?', deleteDivisionText: 'Deleting this division will remove it, and it can’t be restored.',
  deleteDepartmentText: 'Deleting this department will remove it, and it can’t be restored.',
  cleanupIncomplete: 'File cleanup is incomplete. The SOPs are unavailable. Retry file cleanup to finish deleting this department.',
  cleanupPending: 'File cleanup is still pending. Retry file cleanup to continue safely.',
  retryCleanup: 'Retry file cleanup',
  cleanupDescription: 'This deletion was already confirmed. Retry to remove any remaining files and finish deleting the department.',
  saved: 'Changes saved.', removed: 'Deleted successfully.',
  retry: 'Retry', loadFailed: 'Could not load organizational data. Try again.',
  failed: 'Could not save changes. Try again.', conflict: 'Someone else changed this record. Refresh the page and try again.',
  forbidden: 'Only an active Admin can manage divisions and departments.',
  // Under the Name field when another active division or department already has the name (23505).
  duplicateDivisionName: 'A division with this name already exists. Please choose a different name.',
  duplicateDepartmentName: 'A department with this name already exists. Please choose a different name.',
  // Under the Name field when another active department or division of the organization already has the name (trimmed,
  // ignoring case, runs of spaces as one; name_in_use_unit, 23505, 20261208160000).
  duplicateUnitName: 'This name is already used by another department or division.',
  // Under the Email field when another active division of the organization already has the email (23505).
  duplicateDivisionEmail: 'This email is already used by another division.',
  // Under the Email field when another active department or division of the organization already has the email
  // (email_in_use_unit, 23505, 20261208130000).
  duplicateUnitEmail: 'This email is already used by another department or division.',
  invalid: 'Check the fields and try again.',
  activeWorkflow: 'Some of this department’s SOPs are in review or approval, or have a compliance check running. Finish or withdraw them first, then try again.',
  requiredName: 'Enter a name (up to 100 characters).', invalidEmail: 'Enter a valid email address, e.g. name@example.com (up to 254 characters).',
  descriptionLong: 'Use at most 500 characters.', requiredDivision: 'Select a division.',
  // Required in Add/Edit Division and Add/Edit Department alike.
  requiredEmail: 'Enter an email address.', requiredDescription: 'Enter a description.',
  positions: 'Positions', positionsTitle: 'Positions: {name}',
  positionsHint: 'An employee assigned to a department needs at least one position. The first one is the primary position.',
  positionLabel: 'Position {n}', addPosition: 'Add position', removePosition: 'Remove position {n}',
  positionRequired: 'An employee needs at least one position in their department.',
  positionTooLong: 'Use at most 100 characters.', positionsLimit: 'Use at most 10 positions.',
  divisionDetails: 'Division details', departmentsInDivision: 'Departments',
  others: 'Others', directoryGroup: 'Directory section', departmentSection: 'Current department',
} as const
