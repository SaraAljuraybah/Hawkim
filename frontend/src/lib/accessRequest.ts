// Checks for the Request Hawkim form. The access-requests Edge Function checks the same rules again.
// No Position: the applicant becomes the Super Admin, and Admins have no position.

import { reviewRequestEn } from '../content/accessRequest.en'
import type { NationalAddressField, OrganizationProfileField } from '../content/types'
import type { AccessRequestView } from '../services/accessRequests'
import { lacksHttps, organizationDetailProblem, type OrganizationLocation } from './organizationDetails'

/**
 * `email` is the contact person's email. The organization's details are `organization…`: the Website is
 * `organizationWebsite`, never `website` (the hidden field for bots).
 */
export type RequestField =
  | 'organization' | 'contactName' | 'email' | 'phone'
  | 'organizationEmail' | NationalAddressRequestField | 'organizationMapsUrl' | 'organizationWebsite' | 'organizationDescription'
  | 'approxUsers' | 'message'
/** The National address on the form (20261230120000): five fields, required when the National address is chosen. */
export type NationalAddressRequestField =
  | 'organizationBuildingNumber' | 'organizationStreetName' | 'organizationDistrict' | 'organizationCity' | 'organizationPostalCode'
/**
 * What was typed, and the location chosen (20261230120000): the National address or the Google Maps link. What was
 * typed for the other one is kept while on the page, but neither checked nor sent.
 */
export type RequestValues = Record<RequestField, string> & { organizationLocation: OrganizationLocation }
/** Where a problem shows: a field. */
export type RequestErrorKey = RequestField
/**
 * `sameEmail`: the organization email is the contact person's email (PBI 1). `httpsRequired`: a website or Google
 * Maps link that would be valid with https:// (none, or http://). `buildingNumber` / `postalCode`: not 4 / 5 digits.
 */
export type FieldProblem =
  | 'required' | 'email' | 'phone' | 'approxUsers' | 'url' | 'mapsUrl' | 'httpsRequired' | 'buildingNumber' | 'postalCode' | 'tooLong' | 'sameEmail'

/** The National address fields on the form, and the Organization Profile value each one is saved to. */
export const NATIONAL_ADDRESS_REQUEST_FIELDS: readonly [NationalAddressRequestField, NationalAddressField][] = [
  ['organizationBuildingNumber', 'buildingNumber'], ['organizationStreetName', 'streetName'], ['organizationDistrict', 'district'],
  ['organizationCity', 'city'], ['organizationPostalCode', 'postalCode'],
]

/** The problems in the form's order (focus goes to the first). */
export const REQUEST_ERROR_ORDER: readonly RequestErrorKey[] = [
  'organization', 'organizationEmail',
  'organizationBuildingNumber', 'organizationStreetName', 'organizationDistrict', 'organizationCity', 'organizationPostalCode',
  'organizationMapsUrl', 'organizationWebsite', 'organizationDescription',
  'approxUsers',
  'contactName', 'email', 'phone',
  'message',
]

/** The organization's details on the form, and the Organization Profile value whose rules they follow. */
const ORGANIZATION_DETAILS: readonly [RequestField, OrganizationProfileField][] = [
  ['organizationEmail', 'email'], ...NATIONAL_ADDRESS_REQUEST_FIELDS, ['organizationMapsUrl', 'mapsUrl'],
  ['organizationWebsite', 'website'], ['organizationDescription', 'description'],
]
/** The fields of each location choice: only the chosen one's are checked (and required). */
export const LOCATION_FIELDS: Record<OrganizationLocation, readonly RequestField[]> = {
  national: NATIONAL_ADDRESS_REQUEST_FIELDS.map(([field]) => field),
  maps: ['organizationMapsUrl'],
}
/** Required: the organization email, the chosen location and the description; the website is optional. */
const OPTIONAL_DETAILS: readonly RequestField[] = ['organizationWebsite']

const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/

/** A Saudi mobile number as +9665XXXXXXXX (the format profiles use), or undefined. */
export function normalizePhone(input: string): string | undefined {
  const digits = input.replace(/[\s\-().]/g, '')
  const match = digits.match(/^(?:\+966|00966|966|0)?(5\d{8})$/)
  return match ? `+966${match[1]}` : undefined
}

/**
 * The problem of each field; empty when the form can be sent. The organization's details follow the Organization
 * Profile's rules (lib/organizationDetails.ts): the organization email, the chosen location (the five National address
 * fields, or the Google Maps link) and the description are required; the website is optional. The location not chosen
 * is not checked. The organization email must be different from the contact person's email (ignoring case and spaces).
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
  const otherLocation = LOCATION_FIELDS[values.organizationLocation === 'maps' ? 'national' : 'maps']
  for (const [field, profileField] of ORGANIZATION_DETAILS) {
    if (otherLocation.includes(field)) continue
    const required = !OPTIONAL_DETAILS.includes(field)
    const problem = required && !text(field) ? 'required' : organizationDetailProblem(profileField, values[field])
    if (problem) problems[field] = problem
  }
  // A link that is right but for its https://: say so rather than "Enter a Google Maps link." or the website's message.
  if (problems.organizationMapsUrl === 'mapsUrl' && lacksHttps('mapsUrl', values.organizationMapsUrl)) problems.organizationMapsUrl = 'httpsRequired'
  if (problems.organizationWebsite === 'url' && lacksHttps('website', values.organizationWebsite)) problems.organizationWebsite = 'httpsRequired'
  if (!problems.organizationEmail && text('organizationEmail').toLowerCase() === text('email').toLowerCase()) {
    problems.organizationEmail = 'sameEmail'
  }
  const users = Number(text('approxUsers'))
  if (!text('approxUsers')) problems.approxUsers = 'required'
  else if (!Number.isInteger(users) || users < 1 || users > 100000) problems.approxUsers = 'approxUsers'
  if (text('message').length > 2000) problems.message = 'tooLong'
  return problems
}

/**
 * What a change to `field` re-checks, once each was left (or after Send Request): the field itself, and what
 * depends on it. The organization email must differ from the contact person's email.
 */
export function recheckedOnChange(field: RequestField): RequestErrorKey[] {
  if (field === 'email') return ['email', 'organizationEmail']
  return [field]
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
 * sent before Position was removed may have it; newer ones never do. The organization's details show "Not
 * provided" when the request has none (sent before the form asked for them, or an optional one). The location as
 * chosen (20261230120000): a request with only a Google Maps link doesn't list the five National address fields, and
 * one with only a National address doesn't list the link. The Previous address only when the request has one (sent
 * before the National address).
 */
export function reviewDetails(request: AccessRequestView): [string, string][] {
  const labels = reviewRequestEn.labels
  const given = (value: string | null | undefined) => value || reviewRequestEn.notProvided
  const mapsOnly = !!request.organizationMapsUrl && !request.organizationBuildingNumber
  const nationalOnly = !!request.organizationBuildingNumber && !request.organizationMapsUrl
  const nationalRows: [string, string][] = mapsOnly ? [] : [
    [labels.organizationBuildingNumber, given(request.organizationBuildingNumber)],
    [labels.organizationStreetName, given(request.organizationStreetName)],
    [labels.organizationDistrict, given(request.organizationDistrict)],
    [labels.organizationCity, given(request.organizationCity)],
    [labels.organizationPostalCode, given(request.organizationPostalCode)],
  ]
  // The contact person first, then the organization (as on the form).
  return [
    [labels.contactName, request.contactName],
    ...(request.jobTitle ? [[labels.jobTitle, request.jobTitle] as [string, string]] : []),
    [labels.email, request.email],
    [labels.phone, request.phone],
    [labels.organization, request.organization],
    [labels.organizationEmail, given(request.organizationEmail)],
    ...nationalRows,
    ...(request.organizationAddress ? [[labels.organizationAddress, request.organizationAddress] as [string, string]] : []),
    ...(nationalOnly ? [] : [[labels.organizationMapsUrl, given(request.organizationMapsUrl)] as [string, string]]),
    [labels.organizationWebsite, given(request.organizationWebsite)],
    [labels.organizationDescription, given(request.organizationDescription)],
    [labels.approxUsers, String(request.approxUsers)],
    [labels.message, request.message || reviewRequestEn.noMessage],
    [labels.received, new Date(request.createdAt).toLocaleString('en-GB', { dateStyle: 'medium', timeStyle: 'short' })],
  ]
}
