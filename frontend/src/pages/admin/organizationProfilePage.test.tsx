import { describe, expect, it, vi } from 'vitest'
import { renderToStaticMarkup } from 'react-dom/server'
import { MemoryRouter } from 'react-router-dom'
import { showsPreviousAddress, type OrganizationProfile } from '../../services/organizationProfile'
import { OrganizationProfilePage, ProfileForm, ProfileView } from './OrganizationProfilePage'

vi.mock('../../hooks/useDocumentTitle', () => ({ useDocumentTitle: () => {} }))
vi.mock('../../state/sessionContext', () => ({ useCurrentUser: () => ({ id: 'super' }) }))
vi.mock('../../hooks/useSuperAdmin', () => ({ useSuperAdmin: () => ({ status: 'ready', superAdminId: 'super' }) }))

const saved: OrganizationProfile = {
  name: 'Riyadh Pharma', email: 'info@riyadh-pharma.test', description: 'Makes medicines.',
  buildingNumber: '1234', streetName: 'King Fahd Road', district: 'Al Olaya', city: 'Riyadh', postalCode: '12345',
  mapsUrl: 'https://maps.google.com/?q=riyadh', website: 'https://riyadh-pharma.test', previousAddress: '', location: 'national',
}
/** An organization that saved a Google Maps link as its location (no National Address). */
const mapsOnly: OrganizationProfile = {
  ...saved, buildingNumber: '', streetName: '', district: '', city: '', postalCode: '', location: 'maps',
}
/** An organization whose address was saved as one text before the National Address, which isn't saved yet. */
const older: OrganizationProfile = {
  ...saved, buildingNumber: '', streetName: '', district: '', city: '', postalCode: '', previousAddress: 'Old Road 1, Riyadh',
}
const NATIONAL = ['buildingNumber', 'streetName', 'district', 'city', 'postalCode'] as const
const view = (profile = saved) => renderToStaticMarkup(<ProfileView profile={profile} />)
const form = (profile = saved) => renderToStaticMarkup(<MemoryRouter><ProfileForm initial={profile} onSaved={() => {}} onCancel={() => {}} /></MemoryRouter>)

describe('Organization Profile', () => {
  it('is a page with one h1, loading the saved profile from the database', () => {
    const html = renderToStaticMarkup(<MemoryRouter><OrganizationProfilePage /></MemoryRouter>)
    expect(html.match(/<h1/g)).toHaveLength(1)
    expect(html).toContain('>Organization Profile</h1>')
    expect(html).toContain('Loading the organization profile…')
  })

  it('shows every value, the email with its copy button and the links opening in a new tab', () => {
    const html = view()
    for (const label of [
      'Organization Name', 'Organization Email', 'Description', 'National Address', 'Building Number', 'Street Name', 'District', 'City',
      'Postal Code', 'Google Maps Link', 'Website',
    ]) {
      expect(html).toContain(`>${label}</dt>`)
    }
    for (const [key, value] of Object.entries(saved)) if (value && key !== 'location') expect(html).toContain(value)
    expect(html).toContain('aria-label="Copy the organization’s email"')
    expect(html).toMatch(/<a href="https:\/\/maps\.google\.com\/\?q=riyadh" target="_blank" rel="noopener noreferrer" aria-label="Google Maps Link \(opens in a new tab\)"/)
    expect(html).toMatch(/<a href="https:\/\/riyadh-pharma\.test" target="_blank" rel="noopener noreferrer"/)
  })

  it('puts the five National Address values in ONE box (two columns, stacked on phones), the Google Maps Link outside it', () => {
    const html = view()
    const box = html.match(/<dl class="grid gap-4 rounded-lg border border-beige p-4 sm:grid-cols-2">(.*?)<\/dl>/)![1]
    expect([...box.matchAll(/<dt[^>]*>([^<]+)<\/dt>/g)].map((match) => match[1])).toEqual(['Building Number', 'Street Name', 'District', 'City', 'Postal Code'])
    for (const name of NATIONAL) expect(box).toContain(`>${saved[name]}</dd>`)
    expect(box).not.toContain('Google Maps Link')
  })

  it('shows Not set for values that were never saved, never invented ones', () => {
    const html = view({ ...saved, email: '', buildingNumber: '', streetName: '', district: '', city: '', postalCode: '', mapsUrl: '', website: '' })
    // The email, the five National Address values and the website (no Google Maps Link row: it isn't the location).
    expect(html.match(/>Not set</g)).toHaveLength(7)
    expect(html).not.toContain('<a href')
  })

  it('shows the saved location: a Google Maps Link without the National Address box; a National Address without an empty link', () => {
    const maps = view(mapsOnly)
    expect(maps).toContain('>Google Maps Link</dt>')
    expect(maps).toContain('href="https://maps.google.com/?q=riyadh"')
    expect(maps).not.toContain('National Address')
    expect(maps).not.toContain('Building Number')
    const national = view({ ...saved, mapsUrl: '' })
    expect(national).toContain('>National Address</dt>')
    expect(national).not.toContain('Google Maps Link')
  })

  it('shows the Previous Address only until the National Address is saved, and never changes it', () => {
    expect(view(older)).toContain('>Previous Address</dt>')
    expect(view(older)).toContain('Old Road 1, Riyadh')
    // Once all five are saved it is hidden (the stored value is kept as it is).
    const html = view({ ...saved, previousAddress: 'Old Road 1, Riyadh' })
    expect(html).not.toContain('Previous Address')
    expect(html).not.toContain('Old Road 1, Riyadh')
    // Part of the National Address saved: still shown.
    expect(view({ ...older, buildingNumber: '1234' })).toContain('>Previous Address</dt>')
    expect(showsPreviousAddress(older)).toBe(true)
    expect(showsPreviousAddress({ ...older, previousAddress: '  ' })).toBe(false)
    expect(showsPreviousAddress({ ...saved, previousAddress: 'Old Road 1, Riyadh' })).toBe(false)
    expect(view()).not.toContain('Previous Address')
  })

  it('edits the values with their saved values: all required but the website', () => {
    const html = form()
    const input = (name: string) => html.match(new RegExp(`<input[^>]*name="${name}"[^>]*>`))![0]
    for (const name of ['name', 'email', ...NATIONAL, 'website'] as const) expect(input(name), name).toContain(`value="${saved[name]}"`)
    for (const name of ['name', 'email', ...NATIONAL]) expect(input(name), name).toContain('required=""')
    expect(input('website')).not.toContain('required=""')
    const description = html.match(/<textarea[^>]*name="description"[^>]*>[^<]*<\/textarea>/)![0]
    expect(description).toContain('required=""')
    expect(description).toContain('>Makes medicines.</textarea>')
    // Asterisks: Organization Name, Organization Email, Description, Location and the five National Address fields.
    expect(html.match(/<span aria-hidden="true" class="ml-0\.5 text-status-rejected-fg">\*<\/span>/g)).toHaveLength(9)
    expect(html).toContain('>Website (Optional)</label>')
    expect(html).toContain('type="email"')
    expect(html.match(/type="url"/g)).toHaveLength(1)
    for (const name of ['buildingNumber', 'postalCode']) expect(input(name)).toContain('inputMode="numeric"')
  })

  it('asks for the location with two radio buttons in a group with a legend (no hint), opening on the saved one', () => {
    const html = form()
    const group = html.match(/<fieldset[^>]*>(.*?)<\/fieldset>/)![0]
    expect(group).toMatch(/<legend[^>]*>Location<span/)
    expect(group).toMatch(/^<fieldset class=/)
    expect(html).not.toContain('Choose one')
    const radios = [...group.matchAll(/<input type="radio"[^>]*>/g)].map((match) => match[0])
    for (const radio of radios) expect(radio).toContain('name="location"')
    expect(radios.map((radio) => radio.match(/value="([^"]+)"/)![1])).toEqual(['national', 'maps'])
    expect(radios[0]).toContain('checked=""')
    expect(radios[1]).not.toContain('checked=""')
    expect(group).toContain('>National Address</span>')
    expect(group).toContain('>Google Maps Link</span>')
    // Each radio button names what it shows; the live region (empty until the choice changes) announces it.
    const controls = radios[0].match(/aria-controls="([^"]+)"/)![1]
    expect(html).toContain(`<div id="${controls}"`)
    expect(group).toContain('<p aria-live="polite" class="sr-only"></p>')
  })

  it('shows only the chosen location: the five National Address inputs, or the Google Maps Link (required)', () => {
    const national = form()
    for (const name of NATIONAL) expect(national).toContain(`name="${name}"`)
    expect(national).not.toContain('name="mapsUrl"')
    const maps = form(mapsOnly)
    expect(maps).toMatch(/<input type="radio"[^>]*name="location" checked="" value="maps"/)
    const link = maps.match(/<input[^>]*name="mapsUrl"[^>]*>/)![0]
    expect(link).toContain('required=""')
    expect(link).toContain(`value="${saved.mapsUrl}"`)
    expect(maps).toContain('>Google Maps Link<span')
    for (const name of NATIONAL) expect(maps).not.toContain(`name="${name}"`)
  })

  it('shows the Previous Address read-only with the National Address until it is saved; never as an input', () => {
    const html = form(older)
    // Only the old single-text address saved (a link too or not): opens on the National Address.
    expect(html).toMatch(/<input type="radio"[^>]*name="location" checked="" value="national"/)
    expect(html).toContain('>Previous Address</p>')
    expect(html).toContain('>Old Road 1, Riyadh</p>')
    expect(html).toContain('Your previous address is shown for reference and is not changed.')
    expect(html.indexOf('name="location"')).toBeLessThan(html.indexOf('Previous Address'))
    expect(html.indexOf('Previous Address')).toBeLessThan(html.indexOf('name="buildingNumber"'))
    expect(html).not.toMatch(/<(?:input|textarea)[^>]*name="(?:address|previousAddress)"/)
    expect(form({ ...saved, previousAddress: 'Old Road 1, Riyadh' })).not.toContain('Previous Address')
  })

  it('ends with Cancel and Save Changes', () => {
    const html = form()
    expect(html.indexOf('>Cancel</button>')).toBeLessThan(html.indexOf('>Save Changes</button>'))
    expect(html).toMatch(/<button type="submit"[^>]*>Save Changes<\/button>/)
  })
})
