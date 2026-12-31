import type { NationalAddressField, OrganizationProfileField } from '../content/types'
import {
  hasNationalAddress,
  NATIONAL_ADDRESS_FIELDS,
  nationalAddressValue,
  ORGANIZATION_DETAIL_MAX,
  organizationDetailProblem,
  type OrganizationDetailProblem,
  type OrganizationLocation,
} from '../lib/organizationDetails'
import { notifyOrganizationName } from './organizationSettings'
import { supabase } from './supabase'

/**
 * The organization's details (Organization Profile). A value not saved yet is ''. `previousAddress`: the address
 * saved as one text before the National address (20261230120000); read-only, never sent back. `location`: how the
 * organization gives its location, the National address or the Google Maps link (savedLocation when read; the
 * choice in the form when saving).
 */
export type OrganizationProfile = Record<OrganizationProfileField, string> & { previousAddress: string; location: OrganizationLocation }

export const ORGANIZATION_PROFILE_FIELDS: readonly OrganizationProfileField[] = [
  'name', 'email', 'description', ...NATIONAL_ADDRESS_FIELDS, 'mapsUrl', 'website',
]

/** The most each value may have; the database allows the same (save_organization_profile). */
export const ORGANIZATION_PROFILE_MAX = ORGANIZATION_DETAIL_MAX

export const EMPTY_ORGANIZATION_PROFILE: OrganizationProfile = {
  name: '', email: '', description: '', buildingNumber: '', streetName: '', district: '', city: '', postalCode: '',
  mapsUrl: '', website: '', previousAddress: '', location: 'national',
}

/** Whether the Previous Address shows: there is one, and the National Address isn't saved yet (it is never changed). */
export function showsPreviousAddress(profile: OrganizationProfile): boolean {
  return profile.previousAddress.trim() !== '' && !hasNationalAddress(profile)
}

/**
 * The location an organization saved (20261230120000): the Google Maps link when it has one and neither a National
 * address nor an address saved as one text before it; otherwise the National address (also for an organization with
 * only the previous address, or nothing yet).
 */
export function savedLocation(profile: Omit<OrganizationProfile, 'location'>): OrganizationLocation {
  if (hasNationalAddress(profile)) return 'national'
  return profile.mapsUrl.trim() !== '' && profile.previousAddress.trim() === '' ? 'maps' : 'national'
}

/** The values of each location choice: only the chosen one's are checked (and required), saved and sent. */
export const LOCATION_VALUES: Record<OrganizationLocation, readonly OrganizationProfileField[]> = {
  national: NATIONAL_ADDRESS_FIELDS,
  maps: ['mapsUrl'],
}

/** What can be wrong with a value: missing, not an email, not a link, or too long. */
export type OrganizationProfileProblem = 'required' | OrganizationDetailProblem

/** Where a problem shows: one of the values. */
export type OrganizationProfileErrorKey = OrganizationProfileField

/** The values that must be given: all but the website (the location's, when chosen). */
const REQUIRED: readonly OrganizationProfileField[] = ['name', 'email', 'description', ...NATIONAL_ADDRESS_FIELDS, 'mapsUrl']

/**
 * Every problem (trimmed), as save_organization_profile checks them: name, email, description and the chosen
 * location (the five National address values, or the Google Maps link) are required; the location not chosen is not
 * checked; the website is optional; the email must look like an address; the building number has 4 digits and the
 * postal code 5 (Arabic-Indic digits count); links must start with https://; none may be too long (the shared
 * rules in lib/organizationDetails.ts).
 */
export function organizationProfileProblems(values: OrganizationProfile): Partial<Record<OrganizationProfileErrorKey, OrganizationProfileProblem>> {
  const problems: Partial<Record<OrganizationProfileErrorKey, OrganizationProfileProblem>> = {}
  const other = LOCATION_VALUES[values.location === 'maps' ? 'national' : 'maps']
  for (const field of ORGANIZATION_PROFILE_FIELDS) {
    if (other.includes(field)) continue
    const missing = REQUIRED.includes(field) && !values[field].trim()
    const problem = missing ? 'required' : organizationDetailProblem(field, values[field])
    if (problem) problems[field] = problem
  }
  return problems
}

/** Why saving was refused: not the Super Admin, a value the server refused, or anything else. */
export type OrganizationProfileFailure = 'forbidden' | 'invalid' | 'failed'

export class OrganizationProfileError extends Error {
  readonly reason: OrganizationProfileFailure
  constructor(reason: OrganizationProfileFailure) {
    super(`The organization profile was not saved (${reason})`)
    this.reason = reason
  }
}

const textOf = (value: unknown) => (typeof value === 'string' ? value : '')

/** The stored profile as shown ('' for a value not saved yet). */
function toProfile(data: unknown): OrganizationProfile {
  if (data === null) return { ...EMPTY_ORGANIZATION_PROFILE }
  if (typeof data !== 'object' || Array.isArray(data)) throw new OrganizationProfileError('failed')
  const row = data as Record<string, unknown>
  const profile = {
    name: textOf(row.name), email: textOf(row.email), description: textOf(row.description),
    buildingNumber: textOf(row.buildingNumber), streetName: textOf(row.streetName), district: textOf(row.district),
    city: textOf(row.city), postalCode: textOf(row.postalCode),
    mapsUrl: textOf(row.mapsUrl), website: textOf(row.website),
    previousAddress: textOf(row.address),
  }
  return { ...profile, location: savedLocation(profile) }
}

/** The organization's details from the database (get_organization_profile; active Admins). Throws if they can't be read. */
export async function fetchOrganizationProfile(): Promise<OrganizationProfile> {
  const { data, error } = await supabase().rpc('get_organization_profile')
  if (error) throw new OrganizationProfileError(error.code === '42501' ? 'forbidden' : 'failed')
  return toProfile(data)
}

/**
 * Saves every value (trimmed; the building number and postal code with Arabic-Indic digits as 0 to 9) through
 * save_organization_profile (the Super Admin only; the server checks them again) and returns them as stored. Each
 * value goes to its own column: a new name changes nothing else. Only the chosen location is sent; the other one
 * goes as '' and the database clears it. The previous address is never sent.
 * The top bar's name follows a saved name. Throws an OrganizationProfileError.
 */
export async function saveOrganizationProfile(values: OrganizationProfile): Promise<OrganizationProfile> {
  let response
  try {
    const national = values.location === 'national'
    const address = (field: NationalAddressField) => (national ? nationalAddressValue(field, values[field]) : '')
    response = await supabase().rpc('save_organization_profile', {
      p_name: values.name.trim(), p_email: values.email.trim(), p_description: values.description.trim(),
      p_location: values.location,
      p_building_number: address('buildingNumber'), p_street_name: address('streetName'), p_district: address('district'),
      p_city: address('city'), p_postal_code: address('postalCode'),
      p_maps_url: national ? '' : values.mapsUrl.trim(), p_website: values.website.trim(),
    })
  } catch {
    throw new OrganizationProfileError('failed')
  }
  const { data, error } = response
  if (error) {
    if (error.code === '42501' || error.code?.startsWith('PGRST30')) throw new OrganizationProfileError('forbidden')
    if (error.code === '22023' || error.code === '23514') throw new OrganizationProfileError('invalid')
    throw new OrganizationProfileError('failed')
  }
  const saved = toProfile(data)
  notifyOrganizationName(saved.name)
  return saved
}
