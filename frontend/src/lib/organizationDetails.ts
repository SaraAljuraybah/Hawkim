/*
 * The rules for an organization's details, shared by the Organization Profile (admin portal) and the
 * Request Hawkim form, as the database checks them (save_organization_profile, submit_access_request).
 * Whether a value is required is up to each form.
 */

import type { NationalAddressField, OrganizationLocation, OrganizationProfileField } from '../content/types'

export type { OrganizationLocation }

/** The most each value may have (trimmed). The building number and postal code have exactly 4 and 5 digits. */
export const ORGANIZATION_DETAIL_MAX: Record<OrganizationProfileField, number> = {
  name: 200, email: 254, description: 1000,
  buildingNumber: 4, streetName: 100, district: 100, city: 100, postalCode: 5,
  mapsUrl: 2048, website: 2048,
}

/**
 * How an organization gives its location (20261230120000), one of two: its National address ('national') or a
 * Google Maps link ('maps'). The chosen one is required; the other one is cleared when saving.
 */
export const ORGANIZATION_LOCATIONS: readonly OrganizationLocation[] = ['national', 'maps']

/** The National address's five values (20261230120000), in the order shown. All five are required when chosen. */
export const NATIONAL_ADDRESS_FIELDS: readonly NationalAddressField[] = ['buildingNumber', 'streetName', 'district', 'city', 'postalCode']

/** Arabic-Indic digits (٠ to ٩) as 0 to 9, as the database converts them (national_address_digits). */
export function toLatinDigits(value: string): string {
  return value.replace(/[\u0660-\u0669]/g, (digit) => String(digit.charCodeAt(0) - 0x0660))
}

/** A National address value as it is sent and saved: trimmed; the building number and postal code in 0 to 9. */
export function nationalAddressValue(field: NationalAddressField, value: string): string {
  const text = value.trim()
  return field === 'buildingNumber' || field === 'postalCode' ? toLatinDigits(text) : text
}

/** Whether all five National address values are saved (then the previous single-text address is no longer shown). */
export function hasNationalAddress(values: Record<NationalAddressField, string>): boolean {
  return NATIONAL_ADDRESS_FIELDS.every((field) => values[field].trim() !== '')
}

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/
/** An https:// link with a host that has a dot and no spaces (as the database checks). http:// is refused. */
export const URL_PATTERN = /^https:\/\/[^\s/?#]+\.[^\s]*$/i
/**
 * A Google Maps link, as the database checks it (is_google_maps_link, 20261206140000): https:// on google.com/maps or
 * another Google country domain with /maps (google.sa/maps, google.com.sa/maps, google.co.uk/maps, with or without
 * www.), maps.google.com, maps.app.goo.gl/… or goo.gl/maps. Anything else, YouTube included, is refused.
 */
export const GOOGLE_MAPS_PATTERN =
  /^https:\/\/(?:(?:www\.)?google\.(?:com|[a-z]{2}|com?\.[a-z]{2})\/maps(?:[/?#]\S*)?|maps\.google\.com(?:[/?#]\S*)?|maps\.app\.goo\.gl\/\S+|goo\.gl\/maps(?:[/?#]\S*)?)$/i

/**
 * What can be wrong with a value that was given: not an email, not a link, not a Google Maps link, a building
 * number that isn't 4 digits, a postal code that isn't 5 digits, or too long.
 */
export type OrganizationDetailProblem = 'email' | 'url' | 'mapsUrl' | 'buildingNumber' | 'postalCode' | 'tooLong'

/** A given value's problem (trimmed), or undefined; an empty value has none here. */
export function organizationDetailProblem(field: OrganizationProfileField, value: string): OrganizationDetailProblem | undefined {
  const text = value.trim()
  if (!text) return undefined
  // Checked as the database checks them, after Arabic-Indic digits become 0 to 9.
  if (field === 'buildingNumber') return /^[0-9]{4}$/.test(toLatinDigits(text)) ? undefined : 'buildingNumber'
  if (field === 'postalCode') return /^[0-9]{5}$/.test(toLatinDigits(text)) ? undefined : 'postalCode'
  if (text.length > ORGANIZATION_DETAIL_MAX[field]) return 'tooLong'
  if (field === 'email' && !EMAIL.test(text)) return 'email'
  if (field === 'mapsUrl' && !GOOGLE_MAPS_PATTERN.test(text)) return 'mapsUrl'
  if (field === 'website' && !URL_PATTERN.test(text)) return 'url'
  return undefined
}

/**
 * Whether a website (`website`) or a Google Maps link (`mapsUrl`) that isn't valid would be valid if it started
 * with https://: it has no scheme (e.g. maps.app.goo.gl/abc, www.example.com) or starts with http://. Nothing adds
 * https:// for them: the database and the Edge Function take https:// links only.
 */
export function lacksHttps(field: 'website' | 'mapsUrl', value: string): boolean {
  const text = value.trim()
  if (/^https:\/\//i.test(text)) return false
  return (field === 'mapsUrl' ? GOOGLE_MAPS_PATTERN : URL_PATTERN).test(`https://${text.replace(/^http:\/\//i, '')}`)
}
