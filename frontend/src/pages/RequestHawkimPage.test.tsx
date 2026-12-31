import { describe, expect, it, vi } from 'vitest'
import { renderToStaticMarkup } from 'react-dom/server'
import { MemoryRouter } from 'react-router-dom'
import { requestHawkimEn } from '../content/accessRequest.en'
import { RequestHawkimPage } from './RequestHawkimPage'

vi.mock('../services/accessRequests', () => ({ submitAccessRequest: vi.fn() }))

describe('Request Hawkim page', () => {
  const html = renderToStaticMarkup(<MemoryRouter><RequestHawkimPage /></MemoryRouter>)

  it('asks for the same details as the team’s request email, each with a label', () => {
    for (const label of Object.entries(requestHawkimEn.fields).filter(([key]) => !/(Hint|Placeholder|Counter)$/.test(key)).map(([, value]) => value)) {
      expect(html).toContain(`>${label}`)
    }
    expect(html).toContain('type="email"')
    // The phone: the 8 digits after a fixed "+9665", with the number keyboard; the prefix read before the hint.
    expect(html).toMatch(/<input id="[^"]+" aria-describedby="([^"]+) [^"]+-hint"[^>]*inputMode="numeric"[^>]*name="phone"[^>]*\/><div[^>]*><span id="\1">\+9665<\/span>/)
    expect(html).toContain('>Saudi mobile number: +9665XXXXXXXX</p>')
    expect(requestHawkimEn.errors.phone).toBe('Enter the 8 digits after +9665.')
    expect(html).toContain('<textarea')
    expect(html).toContain(requestHawkimEn.submit)
  })

  it('has a hidden field for bots that people and screen readers never reach', () => {
    const honeypot = html.match(/<input[^>]*name="website"[^>]*>/)![0]
    expect(honeypot).toContain('tabindex="-1"')
    expect(honeypot).toContain('aria-hidden="true"')
  })

  it('marks the required fields like the other forms, and labels the message (Optional) with a counter', () => {
    const marks = html.match(/<span[^>]*text-status-rejected-fg[^>]*>\*<\/span>/g) ?? []
    // Organization name, Organization email, Location, the five National address fields (chosen first), Description,
    // Approximate number of users, and the contact person's Name, Email and Phone (no Position).
    expect(marks).toHaveLength(13)
    expect(html).toContain('>Message (Optional)<')
    expect(html).not.toContain('>Optional.<')
    expect(html).toContain('0 / 2000')
  })

  it('has no Position field (the applicant becomes the Super Admin, and Admins have no position)', () => {
    expect(html).not.toContain('>Position')
    expect(html).not.toContain('organization-title')
  })

  it('asks for the organization and its details first, then the contact person, then the message', () => {
    expect([...html.matchAll(/<(?:input|textarea)[^>]*name="([^"]+)"/g)].map((match) => match[1])).toEqual([
      'organization', 'organizationEmail', 'organizationLocation', 'organizationLocation',
      'organizationBuildingNumber', 'organizationStreetName', 'organizationDistrict', 'organizationCity', 'organizationPostalCode',
      'organizationWebsite', 'organizationDescription', 'approxUsers', 'contactName', 'email', 'phone', 'message', 'website',
    ])
    // The Contact person group's fields are just Name, Email and Phone: its legend gives the context.
    expect(html).not.toContain('Contact person email')
    expect(html).toContain('>Website (Optional)<')
    expect(html).toContain('0 / 1000')
    // The organization email, the National address (chosen first) and the description are required; the website is not.
    const control = (name: string) => html.match(new RegExp(`<(?:input|textarea)[^>]*name="${name}"[^>]*>`))![0]
    for (const name of ['organizationEmail', 'organizationBuildingNumber', 'organizationStreetName', 'organizationDistrict', 'organizationCity', 'organizationPostalCode', 'organizationDescription']) expect(control(name)).toContain('required=""')
    expect(control('organizationWebsite')).not.toContain('required=""')
    expect(control('organizationWebsite')).toContain('type="url"')
  })

  it('asks for the location with two radio buttons (one choice) in a group with a legend, no hint; the National address first', () => {
    const group = html.match(/<fieldset class="[^"]*"><legend[^>]*>Location<.*?<\/fieldset>/)![0]
    expect(group).toMatch(/<legend[^>]*>Location<span aria-hidden="true" class="ml-0\.5 text-status-rejected-fg">\*<\/span><\/legend>/)
    expect(html).not.toContain('Choose one')
    const radios = [...group.matchAll(/<input type="radio"[^>]*>/g)].map((match) => match[0])
    for (const radio of radios) expect(radio).toContain('name="organizationLocation"')
    expect(radios.map((radio) => radio.match(/value="([^"]+)"/)![1])).toEqual(['national', 'maps'])
    expect(radios[0]).toContain('checked=""')
    expect(radios[1]).not.toContain('checked=""')
    expect(group).toContain('>National address</span>')
    expect(group).toContain('>Google Maps link</span>')
    // The radio buttons name the fields they show; a polite live region (empty until the choice changes) announces them.
    const controls = radios[0].match(/aria-controls="([^"]+)"/)![1]
    expect(radios[1]).toContain(`aria-controls="${controls}"`)
    const shown = html.slice(html.indexOf(`<div id="${controls}"`))
    for (const name of ['organizationBuildingNumber', 'organizationStreetName', 'organizationDistrict', 'organizationCity', 'organizationPostalCode']) expect(shown).toContain(`name="${name}"`)
    expect(group).toContain('<p aria-live="polite" class="sr-only"></p>')
    expect(requestHawkimEn.location.shown).toEqual({
      national: 'The five National address fields are shown.', maps: 'The Google Maps link field is shown.',
    })
    // Only the chosen location's fields: no Google Maps link field while the National address is chosen.
    expect(html).not.toContain('name="organizationMapsUrl"')
    expect(requestHawkimEn.fields.organizationMapsUrl).toBe('Google Maps link')
  })

  it('asks for the building number and postal code with the number keyboard and their digits as hints', () => {
    const control = (name: string) => html.match(new RegExp(`<input[^>]*name="${name}"[^>]*>`))![0]
    for (const [name, hint] of [['organizationBuildingNumber', '4 digits'], ['organizationPostalCode', '5 digits']]) {
      expect(control(name)).toContain('inputMode="numeric"')
      const described = control(name).match(/aria-describedby="([^"]+)"/)![1]
      expect(html).toContain(`<p id="${described.split(' ')[0]}"`)
      expect(html).toContain(`>${hint}</p>`)
    }
    for (const name of ['organizationStreetName', 'organizationDistrict', 'organizationCity']) expect(control(name)).toContain('maxLength="100"')
  })

  it('puts the fields in two bordered groups: Organization, then Contact person', () => {
    const groups = [...html.matchAll(/<fieldset class="min-w-0 rounded-lg border border-beige p-4 "><legend class="px-1 text-sm font-bold text-maroon">([^<]+)<\/legend>/g)].map((match) => match[1])
    expect(groups).toEqual(['Organization', 'Contact person'])
    const organization = html.slice(html.indexOf('>Organization</legend>'), html.indexOf('>Contact person</legend>'))
    for (const name of ['organization', 'organizationEmail', 'organizationBuildingNumber', 'organizationStreetName', 'organizationDistrict', 'organizationCity', 'organizationPostalCode', 'organizationWebsite', 'organizationDescription', 'approxUsers']) {
      expect(organization).toContain(`name="${name}"`)
    }
    const contact = html.slice(html.indexOf('>Contact person</legend>'), html.indexOf('name="message"'))
    for (const name of ['contactName', 'email', 'phone']) expect(contact).toContain(`name="${name}"`)
    // The message comes after both groups.
    expect(html.indexOf('>Contact person</legend>')).toBeLessThan(html.indexOf('name="message"'))
  })

  it('keeps the location choice inside Organization, without a second border, its legend like a field label', () => {
    const location = html.match(/<fieldset class="([^"]*)"><legend class="([^"]*)">Location/)!
    expect(location[1]).not.toContain('border')
    expect(location[2]).toBe('mb-1.5 text-sm font-medium text-maroon')
    expect(html.indexOf('>Organization</legend>')).toBeLessThan(html.indexOf('>Location<'))
    expect(html.indexOf('>Location<')).toBeLessThan(html.indexOf('>Contact person</legend>'))
  })

  it('keeps the required asterisks', () => {
    for (const label of [
      'Organization name', 'Organization email', 'Location', 'Building number', 'Street name', 'District', 'City', 'Postal code',
      'Description', 'Approximate number of users', 'Name', 'Email', 'Phone',
    ]) {
      expect(html).toContain(`>${label}<span aria-hidden="true" class="ml-0.5 text-status-rejected-fg">*</span>`)
    }
  })

  it('labels the contact person\'s fields Name, Email and Phone inside the Contact person group, which names them for screen readers', () => {
    // A <fieldset> with its <legend>: screen readers announce "Contact person" with each field in it.
    const group = html.match(/<fieldset class="[^"]*"><legend class="[^"]*">Contact person<\/legend>(.*?)<\/fieldset>/)![1]
    for (const [name, label] of [['contactName', 'Name'], ['email', 'Email'], ['phone', 'Phone']]) {
      const id = group.match(new RegExp(`<input id="([^"]+)"[^>]*name="${name}"`))![1]
      expect(group).toMatch(new RegExp(`<label for="${id}"[^>]*>${label}<span`))
    }
  })

  it('names the contact person in the "required" errors of those fields', () => {
    expect(requestHawkimEn.errors.contactRequired).toEqual({
      contactName: "Enter the contact person's name.",
      email: "Enter the contact person's email.",
      phone: "Enter the contact person's phone number.",
    })
  })

  it('keeps the hidden field for bots apart from the real Website', () => {
    expect(html.match(/name="website"/g)).toHaveLength(1)
    expect(html).toMatch(/<input[^>]*name="organizationWebsite"[^>]*>/)
  })
})

