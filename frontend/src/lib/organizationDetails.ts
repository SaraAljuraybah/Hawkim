/*
 * The rules for an organization's details, shared by the Organization Profile (admin portal) and the
 * Request Hawkim form, as the database checks them (save_organization_profile, submit_access_request).
 * Whether a value is required is up to each form.
 */

import type { OrganizationProfileField } from '../content/types'

/** The most each value may have (trimmed). */
export const ORGANIZATION_DETAIL_MAX: Record<OrganizationProfileField, number> = {
  name: 200, email: 254, description: 1000, address: 300, mapsUrl: 2048, website: 2048,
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

/** What can be wrong with a value that was given: not an email, not a link, not a Google Maps link, or too long. */
export type OrganizationDetailProblem = 'email' | 'url' | 'mapsUrl' | 'tooLong'

/** A given value's problem (trimmed), or undefined; an empty value has none here. */
export function organizationDetailProblem(field: OrganizationProfileField, value: string): OrganizationDetailProblem | undefined {
  const text = value.trim()
  if (!text) return undefined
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

/** The Address group's rule: an address or a Google Maps link, at least one (both is fine). */
export function missingAddressAndMapsUrl(address: string, mapsUrl: string): boolean {
  return !address.trim() && !mapsUrl.trim()
}
