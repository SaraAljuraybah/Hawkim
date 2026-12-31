import { beforeEach, describe, expect, it, vi } from 'vitest'
import { FunctionsFetchError, FunctionsHttpError } from '@supabase/supabase-js'
import { requestHawkimEn } from '../content/accessRequest.en'
import { submitAccessRequest } from './accessRequests'

const invoke = vi.fn()
vi.mock('./supabase', () => ({ supabase: () => ({ functions: { invoke } }) }))

const values = {
  organization: '  Riyadh Pharma ', contactName: 'Lama', email: 'lama@riyadhpharma.example',
  phone: '+966512345678', approxUsers: '25', message: '',
  organizationEmail: ' info@riyadhpharma.example ', organizationBuildingNumber: ' 1234 ', organizationStreetName: ' King Fahd Road ',
  organizationDistrict: ' Al Olaya ', organizationCity: ' Riyadh ', organizationPostalCode: ' 12345 ', organizationMapsUrl: '',
  organizationWebsite: ' https://riyadhpharma.example ', organizationDescription: ' Makes medicines. ',
  organizationLocation: 'national' as const,
}
/** The access-requests Edge Function refusing with this status and error code. */
const refused = (status: number, error: string) =>
  invoke.mockResolvedValue({ data: null, error: new FunctionsHttpError(new Response(JSON.stringify({ error }), { status })) })

beforeEach(() => vi.clearAllMocks())

describe('sending Request Hawkim', () => {
  it('sends the trimmed form and succeeds', async () => {
    invoke.mockResolvedValue({ data: { ok: true }, error: null })
    expect(await submitAccessRequest(values)).toEqual({ ok: true })
    expect(invoke.mock.calls[0][1].body).toMatchObject({ action: 'submit', organization: 'Riyadh Pharma', phone: '+966512345678', approxUsers: 25 })
  })

  it('sends the organization’s details trimmed, the Website as organizationWebsite (website is the field for bots)', async () => {
    invoke.mockResolvedValue({ data: { ok: true }, error: null })
    await submitAccessRequest(values, '')
    expect(invoke.mock.calls[0][1].body).toMatchObject({
      organizationEmail: 'info@riyadhpharma.example', organizationBuildingNumber: '1234', organizationStreetName: 'King Fahd Road',
      organizationDistrict: 'Al Olaya', organizationCity: 'Riyadh', organizationPostalCode: '12345', organizationMapsUrl: '',
      organizationWebsite: 'https://riyadhpharma.example', organizationDescription: 'Makes medicines.', website: '',
      organizationLocation: 'national',
    })
    expect(invoke.mock.calls[0][1].body).not.toHaveProperty('organizationAddress')
  })

  it('sends only the chosen location: a Google Maps link typed while the National address is chosen goes as ""', async () => {
    invoke.mockResolvedValue({ data: { ok: true }, error: null })
    await submitAccessRequest({ ...values, organizationMapsUrl: 'https://maps.app.goo.gl/abc' })
    expect(invoke.mock.calls[0][1].body).toMatchObject({ organizationLocation: 'national', organizationBuildingNumber: '1234', organizationMapsUrl: '' })
  })

  it('sends only the chosen location: with the Google Maps link chosen, the National address goes as ""', async () => {
    invoke.mockResolvedValue({ data: { ok: true }, error: null })
    await submitAccessRequest({ ...values, organizationLocation: 'maps', organizationMapsUrl: ' https://maps.app.goo.gl/abc ' })
    expect(invoke.mock.calls[0][1].body).toMatchObject({
      organizationLocation: 'maps', organizationMapsUrl: 'https://maps.app.goo.gl/abc', organizationBuildingNumber: '',
      organizationStreetName: '', organizationDistrict: '', organizationCity: '', organizationPostalCode: '',
    })
  })

  it('sends the building number and postal code with Arabic-Indic digits as 0 to 9, and Arabic text as typed', async () => {
    invoke.mockResolvedValue({ data: { ok: true }, error: null })
    await submitAccessRequest({ ...values, organizationBuildingNumber: '١٢٣٤', organizationPostalCode: ' ١٢٣٤٥ ', organizationCity: ' الرياض ' })
    expect(invoke.mock.calls[0][1].body).toMatchObject({
      organizationBuildingNumber: '1234', organizationPostalCode: '12345', organizationCity: 'الرياض',
    })
  })

  it('tells when the organization name is already taken (409 organization_taken)', async () => {
    refused(409, 'organization_taken')
    expect(await submitAccessRequest(values)).toEqual({ ok: false, reason: 'organization-taken' })
    expect(requestHawkimEn.errors.organizationTaken).toBe('An organization with this name already exists.')
  })

  it('tells when a request with this email already exists (409 email_taken)', async () => {
    refused(409, 'email_taken')
    expect(await submitAccessRequest(values)).toEqual({ ok: false, reason: 'email-taken' })
    expect(requestHawkimEn.errors.emailTaken).toBe('A request with this email already exists.')
  })

  it('tells when the email already belongs to an account (409 email_registered)', async () => {
    refused(409, 'email_registered')
    expect(await submitAccessRequest(values)).toEqual({ ok: false, reason: 'email-registered' })
    expect(requestHawkimEn.errors.emailRegistered).toBe('This email is already registered with an organization on Hawkim.')
  })

  it('tells when the organization email is the contact email (400 organization_email_same)', async () => {
    refused(400, 'organization_email_same')
    expect(await submitAccessRequest(values)).toEqual({ ok: false, reason: 'organization-email-same' })
  })

  it('no longer has a "too many requests" refusal (one request per email replaces the daily limit)', async () => {
    refused(429, 'too_many_requests')
    expect(await submitAccessRequest(values)).toEqual({ ok: false, reason: 'failed' })
    expect(Object.keys(requestHawkimEn.errors)).not.toContain('tooManyRequests')
  })

  it('keeps the other refusals as they were', async () => {
    refused(400, 'invalid')
    expect(await submitAccessRequest(values)).toEqual({ ok: false, reason: 'invalid' })
    refused(500, 'failed')
    expect(await submitAccessRequest(values)).toEqual({ ok: false, reason: 'failed' })
    invoke.mockResolvedValue({ data: null, error: new FunctionsFetchError('offline') })
    expect(await submitAccessRequest(values)).toEqual({ ok: false, reason: 'not-connected' })
  })
})
