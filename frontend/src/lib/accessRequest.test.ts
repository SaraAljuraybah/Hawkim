import { describe, expect, it } from 'vitest'
import { failureField, normalizePhone, recheckedOnChange, REQUEST_ERROR_ORDER, requestProblems, reviewDetails, type RequestValues } from './accessRequest'
import type { AccessRequestView } from '../services/accessRequests'
import { requestHawkimEn } from '../content/accessRequest.en'

const details = {
  organizationEmail: 'info@riyadhpharma.example', organizationBuildingNumber: '1234', organizationStreetName: 'King Fahd Road',
  organizationDistrict: 'Al Olaya', organizationCity: 'Riyadh', organizationPostalCode: '12345', organizationMapsUrl: '',
  organizationWebsite: '', organizationDescription: 'Makes medicines.', organizationLocation: 'national' as const,
}
const valid: RequestValues = {
  organization: 'Riyadh Pharma Co.', contactName: 'Lama Alotaibi', email: 'lama@riyadhpharma.example',
  phone: '05 1234 5678', approxUsers: '25', message: '', ...details,
}

describe('Request Hawkim form checks', () => {
  it('accepts Saudi mobile numbers in the usual ways and stores them as +9665XXXXXXXX', () => {
    for (const input of ['0512345678', '512345678', '+966512345678', '00966512345678', '+966 51 234 5678', '051-234-5678']) {
      expect(normalizePhone(input)).toBe('+966512345678')
    }
    for (const input of ['0112345678', '05123', '+971512345678', 'phone']) expect(normalizePhone(input)).toBeUndefined()
  })

  it('accepts a complete form, which has no Position (Admins have none)', () => {
    expect(requestProblems(valid)).toEqual({})
    expect(Object.keys(valid)).not.toContain('jobTitle')
  })

  it('names the problem of each field', () => {
    const problems = requestProblems({ ...valid, organization: ' ', email: 'lama', phone: '123', approxUsers: '2.5', message: 'x'.repeat(2001) })
    expect(problems).toEqual({ organization: 'required', email: 'email', phone: 'phone', approxUsers: 'approxUsers', message: 'tooLong' })
    expect(requestProblems({ ...valid, approxUsers: '0' }).approxUsers).toBe('approxUsers')
    expect(requestProblems({ ...valid, contactName: 'x'.repeat(101) }).contactName).toBe('tooLong')
  })
})

describe('Request Hawkim checks as you go (on leaving a field, then as you type; Send Request checks all)', () => {
  const filled: RequestValues = { organization: 'Org', contactName: 'Sara', email: 'sara@org.sa', phone: '+966512345678', approxUsers: '20', message: '', ...details }

  it('finds a wrong email, phone or number of users', () => {
    expect(requestProblems({ ...filled, email: 'sara@' }).email).toBe('email')
    expect(requestProblems({ ...filled, phone: '+9665123' }).phone).toBe('phone')
    expect(requestProblems({ ...filled, approxUsers: '0' }).approxUsers).toBe('approxUsers')
    expect(requestProblems({ ...filled, approxUsers: '2.5' }).approxUsers).toBe('approxUsers')
  })

  it('finds nothing once the values are valid', () => {
    expect(requestProblems(filled)).toEqual({})
  })

  it('finds "required" for an empty required field, so leaving it empty shows it (as Change Password)', () => {
    for (const field of [
      'organization', 'contactName', 'email', 'phone', 'organizationEmail', 'organizationBuildingNumber', 'organizationStreetName',
      'organizationDistrict', 'organizationCity', 'organizationPostalCode', 'organizationDescription', 'approxUsers',
    ] as const) {
      expect(requestProblems({ ...filled, [field]: '' })[field], field).toBe('required')
    }
    // The optional fields have no "required"; nor has the location not chosen.
    for (const field of ['organizationMapsUrl', 'organizationWebsite', 'message'] as const) {
      expect(requestProblems({ ...filled, [field]: '' })[field], field).toBeUndefined()
    }
    expect(requestProblems({ ...filled, organizationLocation: 'maps', organizationMapsUrl: '' }).organizationMapsUrl).toBe('required')
    for (const field of ['organizationBuildingNumber', 'organizationStreetName', 'organizationDistrict', 'organizationCity', 'organizationPostalCode'] as const) {
      expect(requestProblems({ ...filled, organizationLocation: 'maps', organizationMapsUrl: 'https://maps.google.com', [field]: '' })[field], field).toBeUndefined()
    }
  })

  it('finds a wrong organization email, link or a value that is too long', () => {
    expect(requestProblems({ ...filled, organizationEmail: 'info@' }).organizationEmail).toBe('email')
    expect(requestProblems({ ...filled, organizationLocation: 'maps', organizationMapsUrl: 'https://www.youtube.com' }).organizationMapsUrl).toBe('mapsUrl')
    expect(requestProblems({ ...filled, organizationWebsite: 'https://org' }).organizationWebsite).toBe('url')
    expect(requestProblems({ ...filled, organizationStreetName: 'a'.repeat(101) }).organizationStreetName).toBe('tooLong')
    expect(requestProblems({ ...filled, organizationDescription: 'd'.repeat(1001) }).organizationDescription).toBe('tooLong')
  })

  it('re-checks what depends on the changed field: the organization email with the contact email; each other field alone', () => {
    expect(recheckedOnChange('email')).toEqual(['email', 'organizationEmail'])
    for (const field of [
      'organization', 'organizationEmail', 'organizationBuildingNumber', 'organizationStreetName', 'organizationDistrict', 'organizationCity',
      'organizationPostalCode', 'organizationMapsUrl', 'organizationWebsite', 'organizationDescription', 'approxUsers', 'contactName', 'phone', 'message',
    ] as const) {
      expect(recheckedOnChange(field), field).toEqual([field])
    }
  })
})

describe('Request Hawkim: the organization’s details, with the Organization Profile’s rules', () => {
  it('with the National address chosen, needs all five of its fields; a Google Maps link stands in for none of them', () => {
    expect(requestProblems({ ...valid, organizationStreetName: ' ', organizationMapsUrl: 'https://maps.google.com/?q=riyadh' }))
      .toEqual({ organizationStreetName: 'required' })
    expect(requestProblems({ ...valid, organizationMapsUrl: '' })).toEqual({})
    // The Google Maps link isn't checked while the National address is chosen (it isn't sent).
    expect(requestProblems({ ...valid, organizationMapsUrl: 'https://www.youtube.com' })).toEqual({})
  })

  it('with the Google Maps link chosen, needs the link and checks none of the National address fields', () => {
    const maps = { ...valid, organizationLocation: 'maps' as const }
    expect(requestProblems({ ...maps, organizationMapsUrl: '' })).toEqual({ organizationMapsUrl: 'required' })
    expect(requestProblems({ ...maps, organizationMapsUrl: '  ' })).toEqual({ organizationMapsUrl: 'required' })
    expect(requestProblems({ ...maps, organizationMapsUrl: 'https://maps.google.com/?q=riyadh' })).toEqual({})
    expect(requestProblems({
      ...maps, organizationMapsUrl: 'https://maps.google.com/?q=riyadh', organizationBuildingNumber: '12', organizationStreetName: '',
      organizationDistrict: '', organizationCity: '', organizationPostalCode: 'abc',
    })).toEqual({})
  })

  it('takes a building number of exactly 4 digits and a postal code of exactly 5, Arabic-Indic digits included', () => {
    expect(requestProblems({ ...valid, organizationBuildingNumber: '١٢٣٤', organizationPostalCode: ' ١٢٣٤٥ ' })).toEqual({})
    for (const number of ['123', '12345', '12a4', '١٢٣'])
      expect(requestProblems({ ...valid, organizationBuildingNumber: number }), number).toEqual({ organizationBuildingNumber: 'buildingNumber' })
    for (const code of ['1234', '123456', 'abcde', '١٢٣٤'])
      expect(requestProblems({ ...valid, organizationPostalCode: code }), code).toEqual({ organizationPostalCode: 'postalCode' })
    expect(requestHawkimEn.errors.buildingNumber).toBe('Enter the 4-digit building number.')
    expect(requestHawkimEn.errors.postalCode).toBe('Enter the 5-digit postal code.')
  })

  it('takes street name, district and city in Arabic or English, up to 100 characters', () => {
    expect(requestProblems({ ...valid, organizationStreetName: 'طريق الملك فهد', organizationDistrict: 'العليا', organizationCity: 'الرياض' })).toEqual({})
    expect(requestProblems({ ...valid, organizationCity: 'c'.repeat(100) })).toEqual({})
    expect(requestProblems({ ...valid, organizationDistrict: 'd'.repeat(101) })).toEqual({ organizationDistrict: 'tooLong' })
  })

  it('leaves the website optional, and takes https:// links only', () => {
    expect(requestProblems({ ...valid, organizationWebsite: '' })).toEqual({})
    expect(requestProblems({ ...valid, organizationWebsite: 'https://riyadhpharma.example' })).toEqual({})
    expect(requestProblems({ ...valid, organizationWebsite: 'http://riyadhpharma.example' })).toEqual({ organizationWebsite: 'httpsRequired' })
    expect(requestProblems({ ...valid, organizationLocation: 'maps', organizationMapsUrl: 'http://maps.google.com' })).toEqual({ organizationMapsUrl: 'httpsRequired' })
  })

  it('says "The link must start with https://" for a Google Maps link or website that only lacks https:// (none added)', () => {
    expect(requestHawkimEn.errors.httpsRequired).toBe('The link must start with https://')
    for (const link of ['maps.app.goo.gl/abc', 'google.com/maps/place/Riyadh', 'www.google.com.sa/maps', 'maps.google.com', 'goo.gl/maps/xyz',
      'http://maps.app.goo.gl/abc', 'HTTP://google.sa/maps', '  maps.app.goo.gl/abc  ']) {
      expect(requestProblems({ ...valid, organizationLocation: 'maps', organizationMapsUrl: link }).organizationMapsUrl, link).toBe('httpsRequired')
    }
    for (const link of ['www.example.com', 'riyadhpharma.example', 'http://www.example.com', 'example.com/about']) {
      expect(requestProblems({ ...valid, organizationWebsite: link }).organizationWebsite, link).toBe('httpsRequired')
    }
  })

  it(`keeps "Enter a Google Maps link." for a value that isn't a Google Maps link, and the website's message for one that isn't a link`, () => {
    for (const link of ['youtube.com/watch?v=abc', 'http://www.youtube.com', 'https://www.youtube.com', 'riyadh', 'maps', 'ftp://maps.google.com']) {
      expect(requestProblems({ ...valid, organizationLocation: 'maps', organizationMapsUrl: link }).organizationMapsUrl, link).toBe('mapsUrl')
    }
    for (const link of ['example', 'http://example', 'https://example', 'www example.com', 'ftp://example.com']) {
      expect(requestProblems({ ...valid, organizationWebsite: link }).organizationWebsite, link).toBe('url')
    }
    // Valid https:// links have no problem (in any case).
    expect(requestProblems({ ...valid, organizationLocation: 'maps', organizationMapsUrl: 'HTTPS://maps.app.goo.gl/abc', organizationWebsite: 'https://www.example.com' })).toEqual({})
  })

  it('takes only Google Maps links in the Google Maps field, as the Organization Profile (PBI 13)', () => {
    expect(requestProblems({ ...valid, organizationLocation: 'maps', organizationMapsUrl: 'https://www.google.com.sa/maps/place/Riyadh' })).toEqual({})
    expect(requestProblems({ ...valid, organizationLocation: 'maps', organizationMapsUrl: 'https://maps.app.goo.gl/AbC123' })).toEqual({})
    expect(requestProblems({ ...valid, organizationLocation: 'maps', organizationMapsUrl: 'https://www.youtube.com/watch?v=abc' })).toEqual({ organizationMapsUrl: 'mapsUrl' })
    expect(requestHawkimEn.errors.mapsUrl).toBe('Enter a Google Maps link.')
  })

  it('has the same limits as the Organization Profile', () => {
    expect(requestProblems({ ...valid, organizationEmail: `${'e'.repeat(250)}@x.io` })).toEqual({ organizationEmail: 'tooLong' })
    expect(requestProblems({ ...valid, organizationStreetName: 'a'.repeat(100) })).toEqual({})
    expect(requestProblems({ ...valid, organizationDescription: 'd'.repeat(1000) })).toEqual({})
    expect(requestProblems({ ...valid, organizationWebsite: `https://${'w'.repeat(2036)}.com` })).toEqual({})
    expect(requestProblems({ ...valid, organizationWebsite: `https://${'w'.repeat(2037)}.com` })).toEqual({ organizationWebsite: 'tooLong' })
  })

  it('refuses an organization email that is the contact person’s email, ignoring case and spaces (PBI 1)', () => {
    expect(requestProblems({ ...valid, organizationEmail: valid.email })).toEqual({ organizationEmail: 'sameEmail' })
    expect(requestProblems({ ...valid, organizationEmail: '  LAMA@RiyadhPharma.example ', email: 'lama@riyadhpharma.example  ' })).toEqual({ organizationEmail: 'sameEmail' })
    expect(requestHawkimEn.errors.sameEmail).toBe('The organization email must be different from your email.')
    // Another address is fine; an invalid or empty one keeps its own problem.
    expect(requestProblems({ ...valid, organizationEmail: 'info@riyadhpharma.example' })).toEqual({})
    expect(requestProblems({ ...valid, organizationEmail: '', email: '' })).toEqual({ organizationEmail: 'required', email: 'required' })
    expect(requestProblems({ ...valid, organizationEmail: 'lama', email: 'lama' })).toEqual({ organizationEmail: 'email', email: 'email' })
  })

  it('checks in the form\'s order: the organization (the National address, then the Google Maps link), then the contact person (focus goes to the first problem)', () => {
    expect(REQUEST_ERROR_ORDER).toEqual([
      'organization', 'organizationEmail',
      'organizationBuildingNumber', 'organizationStreetName', 'organizationDistrict', 'organizationCity', 'organizationPostalCode', 'organizationMapsUrl',
      'organizationWebsite', 'organizationDescription', 'approxUsers', 'contactName', 'email', 'phone', 'message',
    ])
  })
})

describe('a refused Send Request', () => {
  it('puts "organization taken" on the Organization field (focus moves there)', () => {
    expect(failureField('organization-taken')).toEqual({ field: 'organization', error: 'organizationTaken' })
  })

  it('puts "email taken" on the Email field (focus moves there)', () => {
    expect(failureField('email-taken')).toEqual({ field: 'email', error: 'emailTaken' })
  })

  it('puts "email already registered" on the Email field (focus moves there)', () => {
    expect(failureField('email-registered')).toEqual({ field: 'email', error: 'emailRegistered' })
  })

  it('puts "must be different" on the Organization email field (focus moves there)', () => {
    expect(failureField('organization-email-same')).toEqual({ field: 'organizationEmail', error: 'sameEmail' })
  })

  it('leaves every other refusal above the form', () => {
    for (const reason of ['invalid', 'not-connected', 'failed']) expect(failureField(reason), reason).toBeUndefined()
  })
})

describe('a request on the review page', () => {
  const request: AccessRequestView = {
    organization: 'Riyadh Pharma', contactName: 'Lama Alotaibi', email: 'lama@riyadhpharma.example', phone: '+966512345678',
    approxUsers: 20, message: '', status: 'pending', createdAt: '2026-11-11T08:00:00Z', decidedAt: null, expired: false, accountExists: false,
  }
  const labels = (details: [string, string][]) => details.map(([label]) => label)

  it('lists no Position for a request without one', () => {
    expect(labels(reviewDetails(request))).toEqual([
      'Contact person name', 'Contact person email', 'Phone', 'Organization name', 'Organization email',
      'Building number', 'Street name', 'District', 'City', 'Postal code', 'Google Maps link', 'Website',
      'Description', 'Approximate number of users', 'Message', 'Received',
    ])
    expect(labels(reviewDetails({ ...request, jobTitle: null }))).not.toContain('Position')
    expect(labels(reviewDetails({ ...request, jobTitle: '' }))).not.toContain('Position')
  })

  it('still lists the Position of a request sent before it was removed, after Contact person name', () => {
    const details = reviewDetails({ ...request, jobTitle: 'QPPV' })
    expect(details[0][0]).toBe('Contact person name')
    expect(details[1]).toEqual(['Position', 'QPPV'])
  })

  it('lists the organization’s details of a new request', () => {
    const details = new Map(reviewDetails({
      ...request, organizationEmail: 'info@riyadhpharma.example', organizationBuildingNumber: '1234', organizationStreetName: 'King Fahd Road',
      organizationDistrict: 'Al Olaya', organizationCity: 'Riyadh', organizationPostalCode: '12345',
      organizationMapsUrl: 'https://maps.google.com/?q=riyadh', organizationWebsite: 'https://riyadhpharma.example', organizationDescription: 'Makes medicines.',
    }))
    expect(details.get('Contact person email')).toBe('lama@riyadhpharma.example')
    expect(details.get('Organization email')).toBe('info@riyadhpharma.example')
    expect(details.get('Building number')).toBe('1234')
    expect(details.get('Street name')).toBe('King Fahd Road')
    expect(details.get('District')).toBe('Al Olaya')
    expect(details.get('City')).toBe('Riyadh')
    expect(details.get('Postal code')).toBe('12345')
    // A new request has no previous address.
    expect(details.has('Previous address')).toBe(false)
    expect(details.get('Google Maps link')).toBe('https://maps.google.com/?q=riyadh')
    expect(details.get('Website')).toBe('https://riyadhpharma.example')
    expect(details.get('Description')).toBe('Makes medicines.')
  })

  it('shows "Not provided" for details a request doesn’t have (sent before the form asked, or optional and empty)', () => {
    const old = new Map(reviewDetails(request))
    for (const label of ['Organization email', 'Building number', 'Street name', 'District', 'City', 'Postal code', 'Google Maps link', 'Website', 'Description']) {
      expect(old.get(label), label).toBe('Not provided')
    }
    const partial = new Map(reviewDetails({ ...request, organizationMapsUrl: null, organizationWebsite: '' }))
    expect(partial.get('Google Maps link')).toBe('Not provided')
    expect(partial.get('Website')).toBe('Not provided')
  })

  it('lists only the chosen location of a new request: the five National address fields, or the Google Maps link', () => {
    const national = labels(reviewDetails({ ...request, organizationBuildingNumber: '1234', organizationStreetName: 'King Fahd Road',
      organizationDistrict: 'Al Olaya', organizationCity: 'Riyadh', organizationPostalCode: '12345', organizationMapsUrl: null }))
    expect(national).toContain('Postal code')
    expect(national).not.toContain('Google Maps link')
    const maps = new Map(reviewDetails({ ...request, organizationMapsUrl: 'https://maps.app.goo.gl/abc', organizationBuildingNumber: null }))
    expect(maps.get('Google Maps link')).toBe('https://maps.app.goo.gl/abc')
    for (const label of ['Building number', 'Street name', 'District', 'City', 'Postal code']) expect(maps.has(label), label).toBe(false)
  })

  it('lists the single-text address of a request sent before the National address as "Previous address", after Postal code', () => {
    const details = reviewDetails({ ...request, organizationAddress: 'King Fahd Road, Riyadh' })
    const at = labels(details).indexOf('Previous address')
    expect(details[at]).toEqual(['Previous address', 'King Fahd Road, Riyadh'])
    expect(labels(details)[at - 1]).toBe('Postal code')
    expect(labels(details)[at + 1]).toBe('Google Maps link')
  })
})
