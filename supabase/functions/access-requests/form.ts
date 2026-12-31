// Request Hawkim's form: checking what the website sent, and the request's details as the review email
// shows them. No Deno here, so the website's tests can import it. Used by index.ts (the single-file
// copy, access-requests-single-file.ts, keeps its own copy of the same code).

export const esc = (s: string) =>
  s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&#39;")
export const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/
/** A link as the Organization Profile takes it: https:// and a host with a dot, no spaces. */
export const HTTPS_LINK = /^https:\/\/[^\s/?#]+\.[^\s]*$/i
/** A Google Maps link, as is_google_maps_link (20261206140000) and the website's GOOGLE_MAPS_PATTERN check it. */
export const GOOGLE_MAPS_LINK =
  /^https:\/\/(?:(?:www\.)?google\.(?:com|[a-z]{2}|com?\.[a-z]{2})\/maps(?:[/?#]\S*)?|maps\.google\.com(?:[/?#]\S*)?|maps\.app\.goo\.gl\/\S+|goo\.gl\/maps(?:[/?#]\S*)?)$/i

/** Arabic-Indic digits (٠ to ٩) as 0 to 9, as national_address_digits (20261230120000) and the website convert them. */
export function toLatinDigits(input: string): string {
  return input.replace(/[\u0660-\u0669]/g, (d) => String(d.charCodeAt(0) - 0x0660))
}

/** A Saudi mobile number as +9665XXXXXXXX (the profiles.phone format), or undefined. */
export function normalizePhone(input: string): string | undefined {
  const digits = input.replace(/[\s\-().]/g, "")
  const m = digits.match(/^(?:\+966|00966|966|0)?(5\d{8})$/)
  return m ? `+966${m[1]}` : undefined
}

/** How the organization gives its location (20261230120000): the National address or a Google Maps link. */
export type OrganizationLocation = "national" | "maps"

export type RequestForm = {
  /** No longer asked (the applicant becomes the Super Admin, and Admins have no position): '' when not sent. */
  organization: string; contactName: string; jobTitle: string; email: string; phone: string
  approxUsers: number; message: string
  /** The organization's details ('' for an optional one not given). Website is `organizationWebsite`: `website` is the hidden field for bots. */
  organizationEmail: string; organizationMapsUrl: string
  organizationWebsite: string; organizationDescription: string
  /**
   * The location (20261230120000), one of two: the National address ('national') or a Google Maps link ('maps').
   * The chosen one is required; the other one is '' whatever was sent.
   */
  organizationLocation: OrganizationLocation
  /** The National address: all five required when chosen; the two numbers with Arabic-Indic digits converted. */
  organizationBuildingNumber: string; organizationStreetName: string; organizationDistrict: string
  organizationCity: string; organizationPostalCode: string
}

/** The cleaned form, or the names of the fields that are not valid. */
export function validateForm(input: Record<string, unknown>): { form: RequestForm } | { invalid: string[] } {
  const text = (k: string) => (typeof input[k] === "string" ? (input[k] as string).trim() : "")
  const invalid: string[] = []
  const organization = text("organization"), contactName = text("contactName"), jobTitle = text("jobTitle")
  const email = text("email").toLowerCase(), message = text("message")
  const phone = normalizePhone(text("phone"))
  const approxUsers = Number(input.approxUsers)
  // The organization's details, with the Organization Profile's rules (save_organization_profile).
  const organizationEmail = text("organizationEmail")
  const organizationWebsite = text("organizationWebsite")
  const organizationDescription = text("organizationDescription")
  // The location: only the chosen one is kept (and checked); the other one is '' whatever was sent.
  const location = text("organizationLocation")
  const national = location === "national", maps = location === "maps"
  const organizationMapsUrl = maps ? text("organizationMapsUrl") : ""
  const organizationBuildingNumber = national ? toLatinDigits(text("organizationBuildingNumber")) : ""
  const organizationStreetName = national ? text("organizationStreetName") : ""
  const organizationDistrict = national ? text("organizationDistrict") : ""
  const organizationCity = national ? text("organizationCity") : ""
  const organizationPostalCode = national ? toLatinDigits(text("organizationPostalCode")) : ""
  // 1 to 100 characters counted as the database counts them (code points), on one line.
  const line = (value: string) => [...value].length >= 1 && [...value].length <= 100 && !/\p{Cc}/u.test(value)
  const link = (value: string) => value.length <= 2048 && HTTPS_LINK.test(value)
  if (!organization || organization.length > 200) invalid.push("organization")
  if (!contactName || contactName.length > 100) invalid.push("contactName")
  // Optional: an older form may still send one, and it is checked as before.
  if (jobTitle.length > 100) invalid.push("jobTitle")
  if (!EMAIL.test(email) || email.length > 254) invalid.push("email")
  if (!phone) invalid.push("phone")
  if (!EMAIL.test(organizationEmail) || organizationEmail.length > 254) invalid.push("organizationEmail")
  if (!national && !maps) invalid.push("organizationLocation")
  // The National address, as national_address_problem checks it: 4 and 5 digits, and three texts on one line.
  if (national) {
    if (!/^[0-9]{4}$/.test(organizationBuildingNumber)) invalid.push("organizationBuildingNumber")
    if (!line(organizationStreetName)) invalid.push("organizationStreetName")
    if (!line(organizationDistrict)) invalid.push("organizationDistrict")
    if (!line(organizationCity)) invalid.push("organizationCity")
    if (!/^[0-9]{5}$/.test(organizationPostalCode)) invalid.push("organizationPostalCode")
  }
  // The Google Maps link, as is_google_maps_link checks it.
  if (maps && (!organizationMapsUrl || organizationMapsUrl.length > 2048 || !GOOGLE_MAPS_LINK.test(organizationMapsUrl))) {
    invalid.push("organizationMapsUrl")
  }
  if (organizationWebsite && !link(organizationWebsite)) invalid.push("organizationWebsite")
  if (!organizationDescription || organizationDescription.length > 1000) invalid.push("organizationDescription")
  if (!Number.isInteger(approxUsers) || approxUsers < 1 || approxUsers > 100000) invalid.push("approxUsers")
  if (message.length > 2000) invalid.push("message")
  if (invalid.length) return { invalid }
  return { form: {
    organization, contactName, jobTitle, email, phone: phone!, approxUsers, message,
    organizationEmail, organizationMapsUrl, organizationWebsite, organizationDescription,
    organizationLocation: national ? "national" : "maps",
    organizationBuildingNumber, organizationStreetName, organizationDistrict, organizationCity, organizationPostalCode,
  } }
}

/**
 * Whether the organization email is the contact person's email, ignoring case and spaces (PBI 1). Refused as
 * organization_email_same, as submit_access_request does (20261207120000).
 */
export function sameEmails(f: Pick<RequestForm, "email" | "organizationEmail">): boolean {
  return f.organizationEmail.trim().toLowerCase() === f.email.trim().toLowerCase()
}

/**
 * The request's details in the review email; Position only when the applicant gave one. The location as chosen:
 * the five National address rows, or the Google Maps link.
 */
export function detailsTable(f: RequestForm): string {
  const row = (label: string, value: string) =>
    `<tr><td style="padding:6px 12px 6px 0;color:#6D5D62;white-space:nowrap;vertical-align:top;">${label}</td><td style="padding:6px 0;color:#2A1B20;">${value}</td></tr>`
  const optional = (value: string) => (value ? esc(value) : "—")
  return `<table role="presentation" cellspacing="0" cellpadding="0" border="0" style="margin:12px 0 4px 0;font-size:15px;line-height:22px;">
    ${row("Organization", esc(f.organization))}${row("Contact person", esc(f.contactName))}${f.jobTitle ? row("Position", esc(f.jobTitle)) : ""}
    ${row("Contact person email", esc(f.email))}${row("Phone", esc(f.phone))}
    ${row("Organization email", esc(f.organizationEmail))}
    ${f.organizationLocation === "national"
      ? `${row("Building number", esc(f.organizationBuildingNumber))}${row("Street name", esc(f.organizationStreetName))}
    ${row("District", esc(f.organizationDistrict))}${row("City", esc(f.organizationCity))}${row("Postal code", esc(f.organizationPostalCode))}`
      : row("Google Maps link", esc(f.organizationMapsUrl))}
    ${row("Website", optional(f.organizationWebsite))}${row("Description", esc(f.organizationDescription).replace(/\n/g, "<br>"))}
    ${row("Approximate number of users", String(f.approxUsers))}
    ${row("Message", f.message ? esc(f.message).replace(/\n/g, "<br>") : "—")}</table>`
}
