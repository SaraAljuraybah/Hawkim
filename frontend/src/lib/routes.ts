import type { DepartmentId, RequestType } from '../data/mock/types'

/** The SOP Directory (published SOPs of the active department). */
export const SOP_DIRECTORY_PATH = '/sops'

/** The Organizational Structure page (divisions, departments and their employees). */
export const ORGANIZATIONAL_STRUCTURE_PATH = '/organizational-structure'

/** The Submit a Request form. */
export const SUBMIT_REQUEST_PATH = '/requests/new'

/** My Profile: the signed-in employee's own information. */
export const PROFILE_PATH = '/profile'

/** Set New Password, opened from the password reset email (and the new Admin's welcome email). */
export const RESET_PASSWORD_PATH = '/reset-password'

/**
 * Forgot password's link to Set New Password carries `?reset=forgot`, so the page can tell it apart from the
 * first-time links (invitations, which carry `?invitation=`, and the Super Admin's account-ready email).
 */
export const FORGOT_PASSWORD_RESET_PATH = `${RESET_PASSWORD_PATH}?reset=forgot`

/** Whether Set New Password was opened from a Forgot password email (its address's query). */
export function isForgotPasswordReset(search: string): boolean {
  return new URLSearchParams(search).get('reset') === 'forgot'
}

/** The public Request Hawkim form. */
export const REQUEST_HAWKIM_PATH = '/request-hawkim'

/** The Hawkim team's review page, opened from the request email (?id=…&token=…). */
export const REVIEW_REQUEST_PATH = '/review-request'

/** Path of an SOP's detail page in the SOPs directory. */
export function sopPath(sopId: string): string {
  return `${SOP_DIRECTORY_PATH}/${encodeURIComponent(sopId)}`
}

/** The SOP Directory in the admin portal (read-only), and an SOP opened from it. */
export const ADMIN_SOPS_PATH = '/admin/sops'
export function adminSopPath(sopId: string): string {
  return `${ADMIN_SOPS_PATH}/${encodeURIComponent(sopId)}`
}

/** Path of an SOP's workflow page (the author's view). */
export function mySopPath(sopId: string): string {
  return `/my-sops/${encodeURIComponent(sopId)}`
}

/** Path of an SOP's review page (its reviewers' and approvers' view). */
export function reviewPath(sopId: string): string {
  return `/reviews/${encodeURIComponent(sopId)}`
}

/** Path of an SOP's compliance report for its reviewers and approvers (read-only). */
export function reviewCompliancePath(sopId: string): string {
  return `${reviewPath(sopId)}/compliance`
}

/** Path of the GVP version compliance checks use, read-only, from an SOP's Compliance Overview (its author's and co-authors' view). */
export function sopGuidelinePath(sopId: string): string {
  return `${mySopPath(sopId)}/guideline`
}

/** Path of an SOP's compliance report (the author's and co-authors' view). */
export function complianceReportPath(sopId: string): string {
  return `${mySopPath(sopId)}/compliance`
}

/** Query parameter names that Submit a Request reads to prefill the form. */
export const REQUEST_PREFILL_PARAMS = { type: 'type', department: 'department', sop: 'sop' } as const

/**
 * Link to Submit a Request with "Department Access" and the given department preselected,
 * e.g. /requests/new?type=department-access&department=quality-assurance
 */
export function requestDepartmentAccessPath(departmentId: DepartmentId): string {
  const type: RequestType = 'department-access'
  const params = new URLSearchParams({
    [REQUEST_PREFILL_PARAMS.type]: type,
    [REQUEST_PREFILL_PARAMS.department]: departmentId,
  })
  return `${SUBMIT_REQUEST_PATH}?${params.toString()}`
}

/**
 * Link to Submit a Request with "Regulatory Guideline Addition" preselected, from an SOP's Check Compliance
 * (the form then mentions that SOP and leads back to it), e.g. /requests/new?type=regulatory-guideline-addition&sop=<id>
 */
export function requestGuidelineAdditionPath(sopId?: string): string {
  const type: RequestType = 'regulatory-guideline-addition'
  const params = new URLSearchParams({ [REQUEST_PREFILL_PARAMS.type]: type })
  if (sopId) params.set(REQUEST_PREFILL_PARAMS.sop, sopId)
  return `${SUBMIT_REQUEST_PATH}?${params.toString()}`
}

/** The admin portal's home (its users list); admins opening an employee screen go here. */
export const ADMIN_USERS_PATH = '/admin/users'
/** The Staff page's Deactive Staff tab. */
export const ADMIN_DEACTIVATED_USERS_PATH = `${ADMIN_USERS_PATH}?status=deactivated`

/** My Profile in the admin portal: admins only use the portal. */
export const ADMIN_PROFILE_PATH = '/admin/profile'

/** Where this person's own profile is: admins' is in the admin portal. Signed out: the employee path, which leads to sign-in. */
export function profilePathFor(user: { permissions: string[] } | null | undefined): string {
  return user?.permissions.includes('admin') ? ADMIN_PROFILE_PATH : PROFILE_PATH
}

/** The admin portal's departments list. */
export const ADMIN_DEPARTMENTS_PATH = '/admin/departments'

/** The admin portal's Organization Profile. */
export const ADMIN_ORGANIZATION_PROFILE_PATH = '/admin/organization-profile'

/** Where an admin lands: after signing in, on /admin, and from any employee page. */
export const ADMIN_HOME_PATH = ADMIN_ORGANIZATION_PROFILE_PATH

/** Whether this is the Divisions and Departments page itself (not a department's page under it): the only place the organization name can be edited. */
export function isOrganizationNameEditPage(pathname: string): boolean {
  return pathname.replace(/\/+$/, '') === ADMIN_DEPARTMENTS_PATH
}

/** A department's page in the admin portal, e.g. /admin/departments/quality-assurance */
export function adminDepartmentPath(departmentId: string): string {
  return `${ADMIN_DEPARTMENTS_PATH}/${encodeURIComponent(departmentId)}`
}

/** The query parameter that presets the division of a new department. */
export const NEW_DEPARTMENT_DIVISION_PARAM = 'division'

/** The form to add a department, e.g. /admin/departments/new?division=division-123 */
export function adminNewDepartmentPath(divisionId?: string): string {
  const path = `${ADMIN_DEPARTMENTS_PATH}/new`
  return divisionId ? `${path}?${new URLSearchParams({ [NEW_DEPARTMENT_DIVISION_PARAM]: divisionId })}` : path
}

/** The form to edit a department in the admin portal. */
export function adminDepartmentEditPath(departmentId: string): string {
  return `${adminDepartmentPath(departmentId)}/edit`
}

/** The admin portal's requests list. */
export const ADMIN_REQUESTS_PATH = '/admin/requests'

/** A request's page in the admin portal, e.g. /admin/requests/req-004 */
export function adminRequestPath(requestId: string): string {
  return `${ADMIN_REQUESTS_PATH}/${encodeURIComponent(requestId)}`
}

/** The admin portal's regulations page. */
export const ADMIN_REGULATIONS_PATH = '/admin/regulations'

/** Edit a GVP version, e.g. /admin/regulations/gvp-4-0/edit */
export function adminRegulationEditPath(versionId: string): string {
  return `${ADMIN_REGULATIONS_PATH}/${encodeURIComponent(versionId)}/edit`
}

/** A GVP version's page in the admin portal, e.g. /admin/regulations/gvp-4-0 */
export function adminRegulationPath(versionId: string): string {
  return `${ADMIN_REGULATIONS_PATH}/${encodeURIComponent(versionId)}`
}

/** A user's page in the admin portal, e.g. /admin/users/user-sara */
export function adminUserPath(userId: string): string {
  return `${ADMIN_USERS_PATH}/${encodeURIComponent(userId)}`
}

/** Edit User in the admin portal, e.g. /admin/users/user-sara/edit */
export function adminUserEditPath(userId: string): string {
  return `${adminUserPath(userId)}/edit`
}

/** Manage Organization → Admins: the administrators list. */
export const ADMIN_ADMINS_PATH = '/admin/admins'
/** The Admins page's Deactivated Admins tab. */
export const ADMIN_DEACTIVATED_ADMINS_PATH = `${ADMIN_ADMINS_PATH}?status=deactivated`

/** Add Admin. */
export const ADMIN_NEW_ADMIN_PATH = `${ADMIN_ADMINS_PATH}/new`

/** An administrator's page, e.g. /admin/admins/0b6e… */
export function adminAdminPath(userId: string): string {
  return `${ADMIN_ADMINS_PATH}/${encodeURIComponent(userId)}`
}

/** Edit Admin, e.g. /admin/admins/0b6e…/edit */
export function adminAdminEditPath(userId: string): string {
  return `${adminAdminPath(userId)}/edit`
}
