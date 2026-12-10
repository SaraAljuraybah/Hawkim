// Checks for the Request Hawkim form. The access-requests Edge Function checks the same rules again.
// No Position: the applicant becomes the Super Admin, and Admins have no position.

import { reviewRequestEn } from '../content/accessRequest.en'
import type { OrganizationProfileField } from '../content/types'
import type { AccessRequestView } from '../services/accessRequests'
import { lacksHttps, missingAddressAndMapsUrl, organizationDetailProblem } from './organizationDetails'

/**
 * `email` is the contact person's email. The organization's details are `organization…`: the Website is
 * `organizationWebsite`, never `website` (the hidden field for bots).
 */
export type RequestField =
  | 'organization' | 'contactName' | 'email' | 'phone'
  | 'organizationEmail' | 'organizationAddress' | 'organizationMapsUrl' | 'organizationWebsite' | 'organizationDescription'
  | 'approxUsers' | 'message'
export type RequestValues = Record<RequestField, string>
/** Where a problem shows: a field, or the Address group (Address and Google Maps link both empty). */
export type RequestErrorKey = RequestField | 'addressGroup'
/**
 * `sameEmail`: the organization email is the contact person's email (PBI 1). `httpsRequired`: a website or Google
 * Maps link that would be valid with https:// (none, or http://).
 */
export type FieldProblem = 'required' | 'email' | 'phone' | 'approxUsers' | 'url' | 'mapsUrl' | 'httpsRequired' | 'tooLong' | 'sameEmail'

/** The problems in the form's order (focus goes to the first); the Address group comes before its two fields. */
export const REQUEST_ERROR_ORDER: readonly RequestErrorKey[] = [
  'organization', 'organizationEmail', 'addressGroup', 'organizationAddress', 'organizationMapsUrl', 'organizationWebsite', 'organizationDescription',
  'approxUsers',
  'contactName', 'email', 'phone',
  'message',
]

/** The organization's details on the form, and the Organization Profile value whose rules they follow. */
const ORGANIZATION_DETAILS: readonly [RequestField, OrganizationProfileField][] = [
  ['organizationEmail', 'email'], ['organizationAddress', 'address'], ['organizationMapsUrl', 'mapsUrl'],
  ['organizationWebsite', 'website'], ['organizationDescription', 'description'],
]

const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/

/** A Saudi mobile number as +9665XXXXXXXX (the format profiles use), or undefined. */
export function normalizePhone(input: string): string | undefined {
  const digits = input.replace(/[\s\-().]/g, '')
  const match = digits.match(/^(?:\+966|00966|966|0)?(5\d{8})$/)
  return match ? `+966${match[1]}` : undefined
}

/**
 * The problem of each field (and of the Address group); empty when the form can be sent. The organization's
 * details follow the Organization Profile's rules (lib/organizationDetails.ts): the organization email and the
 * description are required, an address or a Google Maps link (at least one), the website optional. The
 * organization email must be different from the contact person's email (ignoring case and spaces).
 */
export function requestProblems(values: RequestValues): Partial<Record<RequestErrorKey, FieldProblem>> {
  const problems: Partial<Record<RequestErrorKey, FieldProblem>> = {}
  const text = (field: RequestField) => values[field].trim()
  for (const [field, max] of [['organization', 200], ['contactName', 100]] as const) {
    if (!text(field)) problems[field] = 'required'
    else if (text(field).length > max) problems[field] = 'tooLong'
  }
  if (!text('email')) problems.email = 'required'
  else if (!EMAIL_PATTERN.test(text('email')) || text('email').length > 254) problems.email = 'email'
  if (!text('phone')) problems.phone = 'required'
  else if (!normalizePhone(text('phone'))) problems.phone = 'phone'
  for (const [field, profileField] of ORGANIZATION_DETAILS) {
    const required = field === 'organizationEmail' || field === 'organizationDescription'
    const problem = required && !text(field) ? 'required' : organizationDetailProblem(profileField, values[field])
    if (problem) problems[field] = problem
  }
  // A link that is right but for its https://: say so rather than "Enter a Google Maps link." or the website's message.
  if (problems.organizationMapsUrl === 'mapsUrl' && lacksHttps('mapsUrl', values.organizationMapsUrl)) problems.organizationMapsUrl = 'httpsRequired'
  if (problems.organizationWebsite === 'url' && lacksHttps('website', values.organizationWebsite)) problems.organizationWebsite = 'httpsRequired'
  if (!problems.organizationEmail && text('organizationEmail').toLowerCase() === text('email').toLowerCase()) {
    problems.organizationEmail = 'sameEmail'
  }
  if (missingAddressAndMapsUrl(values.organizationAddress, values.organizationMapsUrl)) problems.addressGroup = 'required'
  const users = Number(text('approxUsers'))
  if (!text('approxUsers')) problems.approxUsers = 'required'
  else if (!Number.isInteger(users) || users < 1 || users > 100000) problems.approxUsers = 'approxUsers'
  if (text('message').length > 2000) problems.message = 'tooLong'
  return problems
}

/** The Address group's two boxes: its error shows once focus leaves the group, not when moving between them. */
export const ADDRESS_GROUP_FIELDS: readonly RequestField[] = ['organizationAddress', 'organizationMapsUrl']

/**
 * What a change to `field` re-checks, once each was left (or after Send Request): the field itself, and what
 * depends on it. The organization email must differ from the contact person's email, and the Address group needs
 * one of its two boxes.
 */
export function recheckedOnChange(field: RequestField): RequestErrorKey[] {
  if (field === 'email') return ['email', 'organizationEmail']
  if (ADDRESS_GROUP_FIELDS.includes(field)) return [field, 'addressGroup']
  return [field]
}

/**
 * Whether leaving `field` for `next` (the element taking focus, if any) also checks the Address group: yes,
 * unless focus goes from one of its boxes to the other.
 */
export function leavesAddressGroup(field: RequestField, next: RequestField | undefined): boolean {
  return ADDRESS_GROUP_FIELDS.includes(field) && !(next && next !== field && ADDRESS_GROUP_FIELDS.includes(next))
}

/**
 * A refused Send Request that belongs to one field: its error shows there and focus moves to it (an
 * earlier request already has this organization name or this email, an account already has this email, or the
 * organization email is the contact person's email). Other
 * refusals are shown above the form.
 */
export function failureField(reason: string): { field: RequestField; error: 'organizationTaken' | 'emailTaken' | 'emailRegistered' | 'sameEmail' } | undefined {
  if (reason === 'organization-taken') return { field: 'organization', error: 'organizationTaken' }
  if (reason === 'email-taken') return { field: 'email', error: 'emailTaken' }
  if (reason === 'email-registered') return { field: 'email', error: 'emailRegistered' }
  if (reason === 'organization-email-same') return { field: 'organizationEmail', error: 'sameEmail' }
  return undefined
}

/**
 * A request's details as the review page lists them. Position only when the request has one: requests
 * sent before Position was removed may have it; newer ones never do. The organization's details always
 * show: "Not provided" when the request has none (sent before the form asked for them, or an optional one).
 */
export function reviewDetails(request: AccessRequestView): [string, string][] {
  const labels = reviewRequestEn.labels
  const given = (value: string | null | undefined) => value || reviewRequestEn.notProvided
  // The contact person first, then the organization (as on the form).
  return [
    [labels.contactName, request.contactName],
    ...(request.jobTitle ? [[labels.jobTitle, request.jobTitle] as [string, string]] : []),
    [labels.email, request.email],
    [labels.phone, request.phone],
    [labels.organization, request.organization],
    [labels.organizationEmail, given(request.organizationEmail)],
    [labels.organizationAddress, given(request.organizationAddress)],
    [labels.organizationMapsUrl, given(request.organizationMapsUrl)],
    [labels.organizationWebsite, given(request.organizationWebsite)],
    [labels.organizationDescription, given(request.organizationDescription)],
    [labels.approxUsers, String(request.approxUsers)],
    [labels.message, request.message || reviewRequestEn.noMessage],
    [labels.received, new Date(request.createdAt).toLocaleString('en-GB', { dateStyle: 'medium', timeStyle: 'short' })],
  ]
}
