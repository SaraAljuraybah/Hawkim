import { describe, expect, it } from 'vitest'
import { detailsTable, GOOGLE_MAPS_LINK, sameEmails, validateForm, type RequestForm } from '../../../supabase/functions/access-requests/form.ts'
import { GOOGLE_MAPS_PATTERN } from '../lib/organizationDetails'
import formSource from '../../../supabase/functions/access-requests/form.ts?raw'
import singleFileSource from '../../../supabase/functions/access-requests/access-requests-single-file.ts?raw'
import indexSource from '../../../supabase/functions/access-requests/index.ts?raw'

const valid = {
  organization: ' Riyadh Pharma ', contactName: ' Lama Alotaibi ', email: ' Lama@RiyadhPharma.example ', phone: '0512345678', approxUsers: 20, message: '',
  organizationEmail: ' info@riyadhpharma.example ', organizationBuildingNumber: ' 1234 ', organizationStreetName: ' King Fahd Road ',
  organizationDistrict: ' Al Olaya ', organizationCity: ' Riyadh ', organizationPostalCode: ' 12345 ', organizationMapsUrl: '',
  organizationWebsite: '', organizationDescription: ' Makes medicines. ', organizationLocation: 'national',
}
/** The same request with the Google Maps link chosen as its location. */
const withMaps = { ...valid, organizationLocation: 'maps', organizationMapsUrl: ' https://maps.app.goo.gl/AbC123 ' }

describe('the access-requests Edge Function: Request Hawkim without Position', () => {
  it('accepts a request with no position, stored as empty', () => {
    expect(validateForm(valid)).toEqual({ form: {
      organization: 'Riyadh Pharma', contactName: 'Lama Alotaibi', jobTitle: '', email: 'lama@riyadhpharma.example', phone: '+966512345678', approxUsers: 20, message: '',
      organizationEmail: 'info@riyadhpharma.example', organizationMapsUrl: '',
      organizationWebsite: '', organizationDescription: 'Makes medicines.', organizationLocation: 'national',
      organizationBuildingNumber: '1234', organizationStreetName: 'King Fahd Road', organizationDistrict: 'Al Olaya',
      organizationCity: 'Riyadh', organizationPostalCode: '12345',
    } })
  })

  it('still checks a position sent by an older form (at most 100 characters), trimmed', () => {
    expect(validateForm({ ...valid, jobTitle: ' QPPV ' })).toMatchObject({ form: { jobTitle: 'QPPV' } })
    expect(validateForm({ ...valid, jobTitle: 'x'.repeat(101) })).toEqual({ invalid: ['jobTitle'] })
  })

  it('still requires everything else, and the organization email, the five National address values and a description', () => {
    expect(validateForm({})).toEqual({ invalid: [
      'organization', 'contactName', 'email', 'phone', 'organizationEmail', 'organizationLocation',
      'organizationDescription', 'approxUsers',
    ] })
    expect(validateForm({ organizationLocation: 'national' })).toEqual({ invalid: [
      'organization', 'contactName', 'email', 'phone', 'organizationEmail',
      'organizationBuildingNumber', 'organizationStreetName', 'organizationDistrict', 'organizationCity', 'organizationPostalCode',
      'organizationDescription', 'approxUsers',
    ] })
    expect(validateForm({ organizationLocation: 'maps' })).toEqual({ invalid: [
      'organization', 'contactName', 'email', 'phone', 'organizationEmail', 'organizationMapsUrl',
      'organizationDescription', 'approxUsers',
    ] })
  })

  it('shows no Position row in the review email without a position, and the position when there is one', () => {
    const form = (validateForm(valid) as { form: RequestForm }).form
    const html = detailsTable(form)
    expect(html).not.toContain('>Position<')
    expect(html).toContain('>Organization<')
    expect(html).toContain('>Contact person<')
    expect(detailsTable({ ...form, jobTitle: 'QPPV' })).toContain('>Position</td><td style="padding:6px 0;color:#2A1B20;">QPPV<')
  })
})

describe('the access-requests Edge Function: the organization’s details', () => {
  const invalid = (values: Record<string, unknown>) => {
    const result = validateForm({ ...valid, ...values })
    return 'invalid' in result ? result.invalid : []
  }

  it('takes the Organization Profile’s rules', () => {
    expect(invalid({ organizationEmail: 'info@' })).toEqual(['organizationEmail'])
    expect(invalid({ organizationEmail: `${'e'.repeat(250)}@x.io` })).toEqual(['organizationEmail'])
    expect(invalid({ organizationDescription: 'd'.repeat(1001) })).toEqual(['organizationDescription'])
    expect(invalid({ organizationLocation: 'maps', organizationMapsUrl: `https://${'m'.repeat(2040)}.com` })).toEqual(['organizationMapsUrl'])
    expect(invalid({ organizationWebsite: 'https://riyadh pharma.example' })).toEqual(['organizationWebsite'])
  })

  it('needs a location, one of two: the National address or the Google Maps link', () => {
    for (const location of [undefined, '', 'both', 'NATIONAL']) expect(invalid({ organizationLocation: location }), String(location)).toEqual(['organizationLocation'])
    expect(invalid({ organizationLocation: 'maps' })).toEqual(['organizationMapsUrl'])
    expect(invalid({ ...withMaps })).toEqual([])
  })

  it('keeps only the chosen location: the other one is "" whatever was sent', () => {
    const national = (validateForm({ ...valid, organizationMapsUrl: 'https://www.youtube.com' }) as { form: RequestForm }).form
    expect(national).toMatchObject({ organizationLocation: 'national', organizationBuildingNumber: '1234', organizationMapsUrl: '' })
    const maps = (validateForm({ ...withMaps, organizationBuildingNumber: '12' }) as { form: RequestForm }).form
    expect(maps).toMatchObject({
      organizationLocation: 'maps', organizationMapsUrl: 'https://maps.app.goo.gl/AbC123', organizationBuildingNumber: '',
      organizationStreetName: '', organizationDistrict: '', organizationCity: '', organizationPostalCode: '',
    })
    // The review email lists only the chosen location.
    const labels = (html: string) => [...html.matchAll(/vertical-align:top;">([^<]+)</g)].map((match) => match[1])
    expect(labels(detailsTable(maps))).toContain('Google Maps link')
    expect(labels(detailsTable(maps))).not.toContain('Building number')
    expect(detailsTable(maps)).toContain('>https://maps.app.goo.gl/AbC123<')
    expect(labels(detailsTable(national))).not.toContain('Google Maps link')
    // index.ts and the single file pass the choice to the database.
    for (const file of [indexSource, singleFileSource]) expect(file).toContain('p_organization_location: f.organizationLocation,')
  })

  it('with the National address chosen, needs all five of its values; the Google Maps link and the website are optional', () => {
    expect(invalid({ organizationMapsUrl: '', organizationWebsite: '' })).toEqual([])
    expect(invalid({ organizationStreetName: ' ', organizationMapsUrl: 'https://maps.google.com/?q=riyadh' })).toEqual(['organizationStreetName'])
    expect(invalid({ organizationDistrict: '', organizationCity: '' })).toEqual(['organizationDistrict', 'organizationCity'])
    // A single-text address from an older form stands in for nothing.
    expect(invalid({ organizationAddress: 'King Fahd Road, Riyadh', organizationBuildingNumber: '', organizationPostalCode: '' }))
      .toEqual(['organizationBuildingNumber', 'organizationPostalCode'])
  })

  it('takes a building number of exactly 4 digits and a postal code of exactly 5, Arabic-Indic digits as 0 to 9', () => {
    for (const number of ['123', '12345', '12a4', '12 4', '١٢٣']) expect(invalid({ organizationBuildingNumber: number }), number).toEqual(['organizationBuildingNumber'])
    for (const code of ['1234', '123456', '1234a', '١٢٣٤']) expect(invalid({ organizationPostalCode: code }), code).toEqual(['organizationPostalCode'])
    const form = (validateForm({ ...valid, organizationBuildingNumber: ' ١٢٣٤ ', organizationPostalCode: '١٢٣٤٥' }) as { form: RequestForm }).form
    expect(form).toMatchObject({ organizationBuildingNumber: '1234', organizationPostalCode: '12345' })
  })

  it('takes street name, district and city in Arabic or English, 1 to 100 characters on one line', () => {
    expect(validateForm({ ...valid, organizationStreetName: ' طريق الملك فهد ', organizationDistrict: 'العليا', organizationCity: 'الرياض' }))
      .toMatchObject({ form: { organizationStreetName: 'طريق الملك فهد', organizationDistrict: 'العليا', organizationCity: 'الرياض' } })
    expect(invalid({ organizationStreetName: 's'.repeat(100), organizationCity: 'م'.repeat(100) })).toEqual([])
    expect(invalid({ organizationStreetName: 's'.repeat(101) })).toEqual(['organizationStreetName'])
    expect(invalid({ organizationDistrict: 'Line one\nline two' })).toEqual(['organizationDistrict'])
  })

  it('takes https:// links only', () => {
    expect(invalid({ ...withMaps, organizationMapsUrl: 'http://maps.google.com/?q=riyadh' })).toEqual(['organizationMapsUrl'])
    expect(invalid({ organizationWebsite: 'http://riyadhpharma.example' })).toEqual(['organizationWebsite'])
    expect(invalid({ organizationWebsite: 'riyadhpharma.example' })).toEqual(['organizationWebsite'])
    expect(invalid({ ...withMaps, organizationWebsite: 'https://riyadhpharma.example', organizationMapsUrl: 'HTTPS://maps.google.com/?q=r' })).toEqual([])
  })

  it('takes only Google Maps links in the Google Maps field, as the website and the database (PBI 13)', () => {
    expect(invalid({ ...withMaps, organizationMapsUrl: 'https://www.youtube.com/watch?v=abc' })).toEqual(['organizationMapsUrl'])
    expect(invalid({ ...withMaps, organizationMapsUrl: 'https://google.com.evil.example/maps' })).toEqual(['organizationMapsUrl'])
    expect(invalid({ ...withMaps, organizationMapsUrl: 'https://www.google.com.sa/maps/place/Riyadh' })).toEqual([])
    expect(invalid({ ...withMaps, organizationMapsUrl: 'https://maps.app.goo.gl/AbC123' })).toEqual([])
    expect(invalid({ ...withMaps, organizationMapsUrl: 'https://goo.gl/maps/AbC123' })).toEqual([])
    // The same pattern in the dashboard's single file and in the website.
    expect(GOOGLE_MAPS_LINK.source).toBe(GOOGLE_MAPS_PATTERN.source)
    expect(singleFileSource).toContain(`const GOOGLE_MAPS_LINK =
  /${GOOGLE_MAPS_PATTERN.source}/i`)
  })

  it('keeps the real Website apart from the hidden field for bots (`website`)', () => {
    expect(invalid({ website: 'not checked here' })).toEqual([])
    expect((validateForm({ ...valid, website: 'https://bot.example' }) as { form: RequestForm }).form.organizationWebsite).toBe('')
    expect(indexSource).toContain('if (typeof input.website === "string" && input.website.trim()) return json(200, { ok: true })')
    expect(indexSource).toContain('p_organization_website: f.organizationWebsite')
  })

  it('refuses an organization email that is the contact person’s, ignoring case and spaces (PBI 1)', () => {
    const form = (values: Record<string, unknown>) => (validateForm({ ...valid, ...values }) as { form: RequestForm }).form
    expect(sameEmails(form({}))).toBe(false)
    expect(sameEmails(form({ organizationEmail: ' LAMA@riyadhpharma.EXAMPLE ' }))).toBe(true)
    // Before the database is called, and again when the database refuses it.
    const line = 'if (sameEmails(f)) return fail(400, "organization_email_same")'
    expect(indexSource.indexOf(line)).toBeGreaterThan(-1)
    expect(indexSource.indexOf(line)).toBeLessThan(indexSource.indexOf('rpc<string>("submit_access_request"'))
    expect(indexSource).toContain('if (e instanceof DbError && e.message === "organization_email_same") return fail(400, "organization_email_same")')
  })

  it('lists them in the team’s email, with the contact person’s email named as such', () => {
    const form = (validateForm({ ...valid, organizationWebsite: 'https://riyadhpharma.example' }) as { form: RequestForm }).form
    const html = detailsTable(form)
    const labels = [...html.matchAll(/vertical-align:top;">([^<]+)</g)].map((match) => match[1])
    expect(labels).toEqual([
      'Organization', 'Contact person', 'Contact person email', 'Phone', 'Organization email',
      'Building number', 'Street name', 'District', 'City', 'Postal code',
      'Website', 'Description', 'Approximate number of users', 'Message',
    ])
    expect(html).toContain('>https://riyadhpharma.example<')
    // A website not given: a dash.
    expect(detailsTable({ ...form, organizationWebsite: '' })).toContain('>Website</td><td style="padding:6px 0;color:#2A1B20;">—<')
  })
})

describe('the single-file copy of the function (pasted in the dashboard)', () => {
  /** A function's source, from its declaration to its closing brace at the start of a line. */
  const source = (file: string, name: string) => {
    const text = file.replace(/\r\n/g, '\n')
    const start = text.indexOf(`export function ${name}(`)
    return text.slice(start, text.indexOf('\n}\n', start) + 2)
  }
  /** A declaration's text, up to the end of its line or block. */
  const declaration = (file: string, start: string, end: string) => {
    const text = file.replace(/\r\n/g, '\n')
    const from = text.indexOf(start)
    return text.slice(from, text.indexOf(end, from) + end.length)
  }

  it.each(['validateForm', 'detailsTable', 'normalizePhone', 'sameEmails', 'toLatinDigits'])('has the same %s as form.ts', (name) => {
    expect(source(formSource, name).length).toBeGreaterThan(50)
    expect(source(singleFileSource, name)).toBe(source(formSource, name))
  })

  it('has the same RequestForm and https:// link rule as form.ts', () => {
    expect(declaration(singleFileSource, 'export type RequestForm', '\n}\n')).toBe(declaration(formSource, 'export type RequestForm', '\n}\n'))
    expect(declaration(singleFileSource, 'const HTTPS_LINK', '\n')).toBe(declaration(formSource, 'export const HTTPS_LINK', '\n').replace('export ', ''))
  })

  it('deletes the request when the team email fails, not when the confirmation fails, like index.ts', () => {
    for (const file of [indexSource, singleFileSource]) {
      const text = file.replace(/\r\n/g, '\n')
      const teamCatch = text.slice(text.indexOf('team email for ${id} failed'), text.indexOf('return fail(502, "email_failed")'))
      expect(teamCatch).toContain('await rpc<boolean>("delete_unsent_access_request", { p_id: id, p_token_hash: tokenHash })')
      // A failed delete is logged, and the answer is still 502 email_failed.
      expect(teamCatch).toContain('deleting unsent request ${id} failed:')
      const confirmation = text.slice(text.indexOf('"We received your Hawkim request"'), text.indexOf('request ${id} submitted'))
      expect(confirmation).not.toContain('delete_unsent_access_request')
      // The hash given to delete is the one stored with the request.
      expect(text).toContain('p_token_hash: tokenHash,')
    }
  })

  it('sends and returns the organization’s details like index.ts', () => {
    for (const line of [
      'p_organization_description: f.organizationDescription,',
      'if (e instanceof DbError && e.message === "invalid_organization_details") return fail(400, "invalid")',
      'if (sameEmails(f)) return fail(400, "organization_email_same")',
      'if (e instanceof DbError && e.message === "organization_email_same") return fail(400, "organization_email_same")',
      'organizationDescription: r.organization_description,',
    ]) {
      expect(indexSource).toContain(line)
      expect(singleFileSource).toContain(line)
    }
  })
})
