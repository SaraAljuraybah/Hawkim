import { beforeEach, describe, expect, it, vi } from 'vitest'
import {
  EMPTY_ORGANIZATION_PROFILE,
  fetchOrganizationProfile,
  OrganizationProfileError,
  organizationProfileProblems,
  saveOrganizationProfile,
  savedLocation,
  type OrganizationProfile,
} from './organizationProfile'
import { onOrganizationNameSaved } from './organizationSettings'
import { organizationProfileEn } from '../content/organizationProfile.en'

/*
 * Organization Profile as the browser reads and saves it. The rules are enforced and tested in the database
 * (supabase/tests/organization_profile.sql).
 */

const rpc = vi.fn()
vi.mock('./supabase', () => ({ supabase: () => ({ rpc }) }))
beforeEach(() => vi.clearAllMocks())

const valid: OrganizationProfile = {
  name: 'Riyadh Pharma', email: 'info@riyadh-pharma.test', description: 'Makes medicines.',
  buildingNumber: '1234', streetName: 'King Fahd Road', district: 'Al Olaya', city: 'Riyadh', postalCode: '12345',
  mapsUrl: 'https://maps.google.com/?q=riyadh', website: 'https://riyadh-pharma.test', previousAddress: '', location: 'national',
}

describe('the Organization Profile checks', () => {
  it('accepts ten valid values', () => {
    expect(organizationProfileProblems(valid)).toEqual({})
  })

  it('requires the name, the email, the description and all five National address values', () => {
    expect(organizationProfileProblems(EMPTY_ORGANIZATION_PROFILE)).toEqual({
      name: 'required', email: 'required', description: 'required',
      buildingNumber: 'required', streetName: 'required', district: 'required', city: 'required', postalCode: 'required',
    })
    expect(organizationProfileProblems({ ...valid, district: '   ' })).toEqual({ district: 'required' })
  })

  it('a previous address does not stand in for the National address', () => {
    expect(organizationProfileProblems({ ...EMPTY_ORGANIZATION_PROFILE, ...valid, streetName: '', previousAddress: 'King Fahd Road, Riyadh' }))
      .toEqual({ streetName: 'required' })
  })

  it('takes no website; with the National address chosen, no Google Maps link (it is not checked)', () => {
    expect(organizationProfileProblems({ ...valid, mapsUrl: '' })).toEqual({})
    expect(organizationProfileProblems({ ...valid, website: '' })).toEqual({})
    expect(organizationProfileProblems({ ...valid, mapsUrl: '', website: '' })).toEqual({})
    expect(organizationProfileProblems({ ...valid, mapsUrl: 'https://www.youtube.com' })).toEqual({})
  })

  it('with the Google Maps link chosen, requires the link and checks none of the National address values', () => {
    const maps: OrganizationProfile = { ...valid, location: 'maps' }
    expect(organizationProfileProblems({ ...maps, mapsUrl: ' ' })).toEqual({ mapsUrl: 'required' })
    expect(organizationProfileProblems({ ...maps, buildingNumber: '', streetName: '', district: '', city: '', postalCode: '12' })).toEqual({})
    expect(organizationProfileProblems({ ...EMPTY_ORGANIZATION_PROFILE, location: 'maps' })).toEqual({
      name: 'required', email: 'required', description: 'required', mapsUrl: 'required',
    })
    expect(organizationProfileEn.errors.required.mapsUrl).toBe('Enter the Google Maps link.')
  })

  it('takes a building number of exactly 4 digits and a postal code of exactly 5, Arabic-Indic digits included', () => {
    expect(organizationProfileProblems({ ...valid, buildingNumber: '١٢٣٤', postalCode: '١٢٣٤٥' })).toEqual({})
    expect(organizationProfileProblems({ ...valid, buildingNumber: ' 1234 ', postalCode: ' 12345 ' })).toEqual({})
    for (const buildingNumber of ['123', '12345', '12a4', '12 4', '١٢٣'])
      expect(organizationProfileProblems({ ...valid, buildingNumber }), buildingNumber).toEqual({ buildingNumber: 'buildingNumber' })
    for (const postalCode of ['1234', '123456', '1234a', '١٢٣٤'])
      expect(organizationProfileProblems({ ...valid, postalCode }), postalCode).toEqual({ postalCode: 'postalCode' })
    expect(organizationProfileEn.errors.buildingNumberInvalid).toBeTruthy()
    expect(organizationProfileEn.errors.postalCodeInvalid).toBeTruthy()
  })

  it('takes street, district and city in Arabic or English, up to 100 characters', () => {
    expect(organizationProfileProblems({ ...valid, streetName: 'طريق الملك فهد', district: 'العليا', city: 'الرياض' })).toEqual({})
    expect(organizationProfileProblems({ ...valid, streetName: 's'.repeat(100) })).toEqual({})
    expect(organizationProfileProblems({ ...valid, streetName: 's'.repeat(101), district: 'd'.repeat(101), city: 'c'.repeat(101) }))
      .toEqual({ streetName: 'tooLong', district: 'tooLong', city: 'tooLong' })
  })

  it('rejects an invalid email and links that do not start with https://', () => {
    expect(organizationProfileProblems({ ...valid, email: 'info@' })).toEqual({ email: 'email' })
    expect(organizationProfileProblems({ ...valid, location: 'maps', mapsUrl: 'maps.google.com' })).toEqual({ mapsUrl: 'mapsUrl' })
    expect(organizationProfileProblems({ ...valid, website: 'ftp://riyadh-pharma.test' })).toEqual({ website: 'url' })
    expect(organizationProfileProblems({ ...valid, website: 'https://riyadh pharma.test' })).toEqual({ website: 'url' })
    expect(organizationProfileProblems({ ...valid, location: 'maps', mapsUrl: 'http://maps.app.goo.gl/abc' })).toEqual({ mapsUrl: 'mapsUrl' })
    expect(organizationProfileProblems({ ...valid, website: 'http://riyadh-pharma.test' })).toEqual({ website: 'url' })
    expect(organizationProfileProblems({ ...valid, location: 'maps', mapsUrl: 'HTTPS://maps.app.goo.gl/abc' })).toEqual({})
  })

  it('takes only Google Maps links in the Google Maps field (PBI 13)', () => {
    for (const link of [
      'https://www.google.com/maps/place/Riyadh', 'https://google.com/maps?q=riyadh', 'https://www.google.com/maps',
      'https://www.google.com.sa/maps/@24.7,46.6,12z', 'https://google.sa/maps', 'https://www.google.co.uk/maps/place/London',
      'https://maps.google.com', 'https://maps.google.com/?q=riyadh', 'https://maps.app.goo.gl/AbC123', 'https://goo.gl/maps/AbC123',
      'HTTPS://WWW.GOOGLE.COM/MAPS',
    ]) expect(organizationProfileProblems({ ...valid, location: 'maps', mapsUrl: link }), link).toEqual({})
    for (const link of [
      'https://www.youtube.com/watch?v=abc', 'https://www.google.com/search?q=maps', 'https://www.google.com/mapsfake',
      'https://google.com.evil.example/maps', 'https://evil.example/google.com/maps', 'https://maps.google.com.evil.example',
      'https://maps.app.goo.gl/', 'https://goo.gl/abc', 'https://maps.apple.com/?q=riyadh', 'http://www.google.com/maps',
      'https://www.google.com/maps/place/Riyadh Pharma',
    ]) expect(organizationProfileProblems({ ...valid, location: 'maps', mapsUrl: link }), link).toEqual({ mapsUrl: 'mapsUrl' })
    expect(organizationProfileEn.errors.mapsUrlInvalid).toBe('Enter a Google Maps link.')
  })

  it('rejects values that are too long', () => {
    expect(organizationProfileProblems({ ...valid, name: 'n'.repeat(201) })).toEqual({ name: 'tooLong' })
    expect(organizationProfileProblems({ ...valid, description: 'd'.repeat(1001) })).toEqual({ description: 'tooLong' })
  })
})

describe('loading the profile', () => {
  it('reads get_organization_profile; nothing saved yet is empty values, never invented ones', async () => {
    rpc.mockResolvedValue({ data: null, error: null })
    await expect(fetchOrganizationProfile()).resolves.toEqual(EMPTY_ORGANIZATION_PROFILE)
    rpc.mockResolvedValue({ data: { name: 'Old Name', email: null, description: null, address: null, mapsUrl: null, website: null }, error: null })
    await expect(fetchOrganizationProfile()).resolves.toEqual({ ...EMPTY_ORGANIZATION_PROFILE, name: 'Old Name' })
    expect(rpc).toHaveBeenCalledWith('get_organization_profile')
  })

  it('reads the National address, and the old single-text address as the previous address', async () => {
    rpc.mockResolvedValue({
      data: {
        name: 'Riyadh Pharma', address: 'King Fahd Road, Riyadh',
        buildingNumber: '1234', streetName: 'King Fahd Road', district: 'Al Olaya', city: 'Riyadh', postalCode: '12345',
      },
      error: null,
    })
    await expect(fetchOrganizationProfile()).resolves.toEqual({
      ...EMPTY_ORGANIZATION_PROFILE, name: 'Riyadh Pharma', previousAddress: 'King Fahd Road, Riyadh',
      buildingNumber: '1234', streetName: 'King Fahd Road', district: 'Al Olaya', city: 'Riyadh', postalCode: '12345',
    })
  })

  it('opens on the saved location: the Google Maps link when only it is saved; otherwise the National address', async () => {
    rpc.mockResolvedValue({ data: { name: 'Riyadh Pharma', mapsUrl: 'https://maps.app.goo.gl/abc' }, error: null })
    await expect(fetchOrganizationProfile()).resolves.toMatchObject({ location: 'maps', mapsUrl: 'https://maps.app.goo.gl/abc' })
    const { location: _ignored, ...national } = valid
    void _ignored
    expect(savedLocation(national)).toBe('national')
    expect(savedLocation({ ...national, mapsUrl: '' })).toBe('national')
    expect(savedLocation({ ...national, buildingNumber: '', streetName: '', district: '', city: '', postalCode: '' })).toBe('maps')
    // Only the old single-text address (with or without a link): the National address, with the Previous address shown.
    const old = { ...EMPTY_ORGANIZATION_PROFILE, previousAddress: 'King Fahd Road, Riyadh' }
    expect(savedLocation(old)).toBe('national')
    expect(savedLocation({ ...old, mapsUrl: 'https://maps.app.goo.gl/abc' })).toBe('national')
    // Nothing saved yet.
    expect(savedLocation(EMPTY_ORGANIZATION_PROFILE)).toBe('national')
  })

  it('fails when it can not be read', async () => {
    rpc.mockResolvedValue({ data: null, error: { code: '42501' } })
    await expect(fetchOrganizationProfile()).rejects.toEqual(new OrganizationProfileError('forbidden'))
    rpc.mockResolvedValue({ data: 'unexpected', error: null })
    await expect(fetchOrganizationProfile()).rejects.toEqual(new OrganizationProfileError('failed'))
  })
})

describe('saving the profile', () => {
  it('sends each value to its own parameter, trimmed, and returns what was stored', async () => {
    rpc.mockResolvedValue({ data: { ...valid, updatedAt: '2026-11-11T10:00:00Z' }, error: null })
    await expect(saveOrganizationProfile({ ...valid, name: '  Riyadh Pharma  ' })).resolves.toEqual(valid)
    expect(rpc).toHaveBeenCalledExactlyOnceWith('save_organization_profile', {
      p_name: 'Riyadh Pharma', p_email: valid.email, p_description: valid.description, p_location: 'national',
      p_building_number: '1234', p_street_name: 'King Fahd Road', p_district: 'Al Olaya', p_city: 'Riyadh', p_postal_code: '12345',
      // Only the chosen location is sent: the Google Maps link typed too goes as '' (the database clears it).
      p_maps_url: '', p_website: valid.website,
    })
  })

  it('with the Google Maps link chosen, sends the link and the National address as ""', async () => {
    rpc.mockResolvedValue({ data: { ...valid, buildingNumber: null, streetName: null, district: null, city: null, postalCode: null }, error: null })
    const saved = await saveOrganizationProfile({ ...valid, location: 'maps', mapsUrl: ' https://maps.google.com/?q=riyadh ' })
    expect(rpc.mock.calls[0][1]).toMatchObject({
      p_location: 'maps', p_maps_url: 'https://maps.google.com/?q=riyadh',
      p_building_number: '', p_street_name: '', p_district: '', p_city: '', p_postal_code: '',
    })
    expect(saved).toMatchObject({ location: 'maps', buildingNumber: '', mapsUrl: valid.mapsUrl })
  })

  it('sends Arabic-Indic digits as 0 to 9, keeps Arabic text, and never sends the previous address', async () => {
    rpc.mockResolvedValue({ data: valid, error: null })
    await saveOrganizationProfile({
      ...valid, buildingNumber: ' ١٢٣٤ ', postalCode: '١٢٣٤٥', streetName: ' طريق الملك فهد ', previousAddress: 'Old Road 1',
    })
    const params = rpc.mock.calls[0][1]
    expect(params).toMatchObject({ p_building_number: '1234', p_postal_code: '12345', p_street_name: 'طريق الملك فهد' })
    expect(Object.keys(params)).not.toContain('p_address')
    expect(JSON.stringify(params)).not.toContain('Old Road 1')
  })

  it('tells the top bar about the saved name', async () => {
    const seen: string[] = []
    const stop = onOrganizationNameSaved((name) => seen.push(name))
    rpc.mockResolvedValue({ data: { ...valid, name: 'Riyadh Pharma Group' }, error: null })
    await saveOrganizationProfile({ ...valid, name: 'Riyadh Pharma Group' })
    stop()
    await saveOrganizationProfile(valid)
    expect(seen).toEqual(['Riyadh Pharma Group'])
  })

  it.each([
    [{ code: '42501', hint: 'super-admin-required' }, 'forbidden'],
    [{ code: '22023', hint: 'email' }, 'invalid'],
    [{ code: 'XX000' }, 'failed'],
  ] as const)('explains a refusal (%j)', async (error, reason) => {
    rpc.mockResolvedValue({ data: null, error })
    await expect(saveOrganizationProfile(valid)).rejects.toEqual(new OrganizationProfileError(reason))
  })
})
