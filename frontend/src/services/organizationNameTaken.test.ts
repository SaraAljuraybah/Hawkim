import { beforeEach, describe, expect, it, vi } from 'vitest'
import { FunctionsHttpError } from '@supabase/supabase-js'
import { requestHawkimEn, reviewRequestEn } from '../content/accessRequest.en'
import { failureField } from '../lib/accessRequest'
import singleFileSource from '../../../supabase/functions/access-requests/access-requests-single-file.ts?raw'
import indexSource from '../../../supabase/functions/access-requests/index.ts?raw'
import reviewPageSource from '../pages/ReviewRequestPage.tsx?raw'
import { decideAccessRequest, submitAccessRequest } from './accessRequests'

/*
 * Request Hawkim: the organization name must not belong to an organization that already uses Hawkim
 * (20261209130000_organization_name_taken.sql), on Send Request and again on Accept.
 */

const migrations = import.meta.glob('../../../supabase/migrations/*.sql', { query: '?raw', import: 'default', eager: true }) as Record<string, string>
const rollbacks = import.meta.glob('../../../supabase/scripts/rollback_organization_name_taken.sql', { query: '?raw', import: 'default', eager: true }) as Record<string, string>
const plain = (text: string) => text.replace(/\r/g, '').replace(/--[^\n]*/g, '')
const MIGRATION = '20261209130000_organization_name_taken.sql'
/** The National address (20261230120000) redefines both functions; the name checks below stay as they were. */
const LATER = ['20261230120000_national_address.sql']
const fromThisOrLater = (file: string) => [MIGRATION, ...LATER].some((name) => file.endsWith(name))
const fileText = (suffix: string) => plain(migrations[Object.keys(migrations).find((file) => file.endsWith(suffix))!])
const startOf = (name: string) => new RegExp(`create\\s+(?:or\\s+replace\\s+)?function\\s+public\\.${name}\\s*\\(`, 'i')
/** public.<name> in one SQL text, up to the end of its body. */
function definitionIn(sql: string, name: string): string {
  const at = sql.search(startOf(name))
  if (at < 0) throw new Error(`public.${name} isn't defined here`)
  return sql.slice(at, at + sql.slice(at).search(/\n\$\$;/))
}
function latestDefinition(name: string): { file: string; body: string } {
  const files = Object.keys(migrations).sort().filter((file) => startOf(name).test(plain(migrations[file])))
  const file = files[files.length - 1]
  return { file, body: definitionIn(plain(migrations[file]), name) }
}
const squash = (text: string) => text.replace(/\s+/g, ' ').trim()

describe('the database (20261209130000)', () => {
  it('stops before changing anything if the live functions differ from their latest migrations', () => {
    const sql = fileText(MIGRATION)
    const guard = sql.indexOf('do $guard$')
    expect(guard).toBeGreaterThan(0)
    expect(guard).toBeLessThan(sql.indexOf('create function public.organization_name_key'))
    expect(sql).toContain("is distinct from 'cf5e368ced7869162f9e52f5cd4d8c2b'")
    expect(sql).toContain("is distinct from 'a0db9b6151021fe853c25f6e093ba31d'")
  })

  it('compares names trimmed, ignoring case, runs of spaces as one (as requests are compared), across every organization', () => {
    expect(latestDefinition('organization_name_key').body).toContain("pg_catalog.lower(pg_catalog.regexp_replace(pg_catalog.btrim(coalesce(p_name, ''), ' '), '\\s+', ' ', 'g'))")
    expect(latestDefinition('organization_name_taken').body).toContain('from public.organizations o')
    const sql = fileText(MIGRATION)
    expect(sql).toContain('revoke execute on function public.organization_name_taken(text) from public, anon, authenticated;')
    expect(sql).toContain('grant execute on function public.organization_name_taken(text) to service_role;')
    expect(sql).not.toMatch(/grant [^;]*organization_name_key/i)
  })

  it('submit_access_request: refuses organization_taken for an organization’s name, right after the check on requests', () => {
    const { file, body } = latestDefinition('submit_access_request')
    expect(fromThisOrLater(file), file).toBe(true)
    const requests = body.indexOf('from public.access_requests r\n    where lower(regexp_replace(trim(r.organization)')
    const organizations = body.indexOf('if public.organization_name_taken(p_organization) then')
    expect(requests).toBeGreaterThan(0)
    expect(organizations).toBeGreaterThan(requests)
    expect(organizations).toBeLessThan(body.indexOf('public.email_registered(p_email)'))
    expect(body.slice(organizations, organizations + 140)).toContain("raise exception 'organization_taken' using errcode = 'P0001';")
  })

  it('accept_access_request: refuses organization_taken under a lock on the name, before creating the organization', () => {
    const { file, body } = latestDefinition('accept_access_request')
    expect(fromThisOrLater(file), file).toBe(true)
    const lock = body.indexOf("pg_catalog.hashtext('organization_name:' || public.organization_name_key(v_name))")
    const check = body.indexOf('if public.organization_name_taken(v_name) then')
    expect(lock).toBeGreaterThan(body.indexOf("v_name := pg_catalog.left("))
    expect(check).toBeGreaterThan(lock)
    expect(check).toBeLessThan(body.indexOf('insert into public.organizations'))
    expect(body.slice(check, check + 140)).toContain("raise exception 'organization_taken' using errcode = 'P0001';")
  })

  it('changes no row, and the rollback restores exactly the bodies it replaced', () => {
    const sql = fileText(MIGRATION)
    const outside = sql.replace(/\$(\w*)\$[\s\S]*?\$\1\$/g, '')
    expect(outside).not.toMatch(/\b(update|delete\s+from|insert\s+into)\s+public\./i)
    const rollback = plain(Object.values(rollbacks)[0])
    expect(squash(definitionIn(rollback, 'submit_access_request'))).toBe(squash(definitionIn(fileText('20261207120000_organization_email_different.sql'), 'submit_access_request')))
    expect(squash(definitionIn(rollback, 'accept_access_request'))).toBe(squash(definitionIn(fileText('20261206130000_email_registered.sql'), 'accept_access_request')))
    expect(rollback).toContain('drop function public.organization_name_taken(text);')
    expect(rollback).toContain('drop function public.organization_name_key(text);')
  })
})

describe('the access-requests Edge Function (index.ts and the single-file copy)', () => {
  it.each([['index.ts', indexSource], ['single file', singleFileSource]])('%s: Accept checks the name before creating the account, and maps the refusal', (_, source) => {
    const text = source.replace(/\r\n/g, '\n')
    const accept = text.slice(text.indexOf('async function accept('), text.indexOf('let emailSent = true'))
    const check = accept.indexOf('await rpc<boolean>("organization_name_taken", { p_name: r.organization }) === true) return fail(409, "organization_taken")')
    expect(check).toBeGreaterThan(0)
    expect(check).toBeLessThan(accept.indexOf('link = await accountLink('))
    expect(accept).toContain('if (code === "organization_taken") return fail(409, "organization_taken")')
  })
})

const invoke = vi.fn()
vi.mock('./supabase', () => ({ supabase: () => ({ functions: { invoke } }) }))
const refused = (status: number, error: string) =>
  invoke.mockResolvedValue({ data: null, error: new FunctionsHttpError(new Response(JSON.stringify({ error }), { status })) })
beforeEach(() => vi.clearAllMocks())

describe('the website', () => {
  it('Request Hawkim: the refusal shows under Organization name (focus moves there)', async () => {
    refused(409, 'organization_taken')
    const values = {
      organization: 'medcare', contactName: 'Lama', email: 'lama@example.com', phone: '+966512345678', approxUsers: '5', message: '',
      organizationEmail: 'info@example.com', organizationBuildingNumber: '1234', organizationStreetName: 'King Fahd Road',
      organizationDistrict: 'Al Olaya', organizationCity: 'Riyadh', organizationPostalCode: '12345', organizationMapsUrl: '', organizationWebsite: '', organizationDescription: 'A pharmacy.',
      organizationLocation: 'national' as const,
    }
    const result = await submitAccessRequest(values)
    expect(result).toEqual({ ok: false, reason: 'organization-taken' })
    expect(failureField('organization-taken')).toEqual({ field: 'organization', error: 'organizationTaken' })
    expect(requestHawkimEn.errors.organizationTaken).toBe('An organization with this name already exists.')
  })

  it('the review page: Accept refused with its own message', async () => {
    refused(409, 'organization_taken')
    expect(await decideAccessRequest('id', 'token', 'accept')).toEqual({ ok: false, reason: 'organization-taken' })
    expect(reviewRequestEn.errors.organizationTaken).toBe('An organization with this name already uses Hawkim.')
    expect(reviewPageSource).toContain("'organization-taken': content.errors.organizationTaken,")
  })
})
