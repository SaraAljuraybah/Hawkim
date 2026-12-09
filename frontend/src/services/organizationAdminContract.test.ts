import { describe, expect, it } from 'vitest'
import serviceSource from './organizationAdmin.ts?raw'
import { managementError } from './organizationAdmin'
import { DuplicateDivisionEmailError, DuplicateNameError, DuplicateUnitEmailError } from '../lib/duplicateNameError'

// Reads the migrations as text: the latest definition of each function is the one the database runs.
const migrations = import.meta.glob('../../../supabase/migrations/*.sql', { query: '?raw', import: 'default', eager: true }) as Record<string, string>
const plain = (text: string) => text.replace(/\r/g, '').replace(/--[^\n]*/g, '')

/** The body of the last migration that (re)defines public.<name>, in file (timestamp) order. */
function latestDefinition(name: string): { file: string; body: string } {
  const start = new RegExp(`create\\s+(?:or\\s+replace\\s+)?function\\s+public\\.${name}\\s*\\(`, 'i')
  const found = Object.keys(migrations).sort().flatMap((file) => {
    const sql = plain(migrations[file])
    const at = sql.search(start)
    if (at < 0) return []
    const end = sql.slice(at).search(/\nend;?\s*\$(?:function)?\$;/i)
    return [{ file, body: sql.slice(at, at + end) }]
  })
  if (found.length === 0) throw new Error(`No migration defines public.${name}`)
  return found[found.length - 1]
}
/** Every message the function raises with errcode 23505. */
const uniqueViolations = (body: string) =>
  [...body.matchAll(/raise exception '((?:[^']|'')*)' using errcode\s*=\s*'23505'/gi)].map((match) => match[1].replace(/''/g, "'"))

describe('the duplicate-name refusals (23505) match between the database and the app', () => {
  it.each([
    ['save_division', 'Division name already exists', 'division'],
    ['save_department', 'Department name or initials already exists', 'department'],
  ] as const)('%s raises %j, and the app recognises it as a duplicate %s name', (fn, message, entity) => {
    const { file, body } = latestDefinition(fn)
    expect(uniqueViolations(body), file).toContain(message)
    expect(serviceSource).toContain(`error.message === '${message}'`)
    const error = managementError({ code: '23505', message })
    expect(error).toBeInstanceOf(DuplicateNameError)
    expect((error as DuplicateNameError).entity).toBe(entity)
  })

  it('save_division raises only the name and the email refusals (20261206160000, 20261208130000, 20261208160000), each recognised by the app', () => {
    const { file, body } = latestDefinition('save_division')
    expect(uniqueViolations(body), file).toEqual(['Division name already exists', 'name_in_use_unit', 'Division email already exists', 'email_in_use_unit'])
    expect(serviceSource).toContain("error.message === 'Division email already exists'")
    expect(managementError({ code: '23505', message: 'Division email already exists' })).toBeInstanceOf(DuplicateDivisionEmailError)
  })

  it.each(['save_department', 'save_division', 'guard_unit_email'])('%s raises the shared email refusal (20261208130000), recognised by the app', (fn) => {
    const { file, body } = latestDefinition(fn)
    expect(uniqueViolations(body), file).toContain('email_in_use_unit')
    expect(serviceSource).toContain("error.message === 'email_in_use_unit'")
    expect(managementError({ code: '23505', message: 'email_in_use_unit' })).toBeInstanceOf(DuplicateUnitEmailError)
  })

  it.each(['save_department', 'save_division', 'guard_unit_name'])('%s raises the shared name refusal (20261208160000), recognised by the app', (fn) => {
    const { file, body } = latestDefinition(fn)
    expect(uniqueViolations(body), file).toContain('name_in_use_unit')
    expect(serviceSource).toContain("error.message === 'name_in_use_unit'")
    const error = managementError({ code: '23505', message: 'name_in_use_unit' })
    expect(error).toBeInstanceOf(DuplicateNameError)
    expect(error.message).toBe('This name is already used by another department or division.')
  })

  it('save_department and save_division check the name after their own name check and before the email check', () => {
    for (const fn of ['save_department', 'save_division']) {
      const violations = uniqueViolations(latestDefinition(fn).body)
      expect(violations.indexOf('name_in_use_unit')).toBe(1)
      expect(violations.indexOf('email_in_use_unit')).toBeGreaterThan(1)
    }
  })

  it('compares names trimmed, ignoring case, runs of spaces as one, across active departments and divisions only', () => {
    const key = latestDefinition('unit_name_key').body
    expect(key).toContain("pg_catalog.regexp_replace(pg_catalog.btrim(coalesce(p_name, '')), '[[:space:]]+', ' ', 'g')")
    expect(key).toContain('pg_catalog.lower(')
    const inUse = latestDefinition('unit_name_in_use').body
    expect(inUse).toContain('d.removed_at is null')
    expect(inUse).toContain('v.is_active is not false')
    // A row that keeps its own name always saves.
    expect(latestDefinition('guard_unit_name').body).toContain("tg_op = 'UPDATE' and public.unit_name_key(old.name) = public.unit_name_key(new.name)")
    const sql = plain(migrations[Object.keys(migrations).find((file) => file.endsWith('20261208160000_unique_unit_name.sql'))!])
    expect(sql).toMatch(/create trigger departments_unit_name_guard before insert or update of name on public\.departments/)
    expect(sql).toMatch(/create trigger divisions_unit_name_guard before insert or update of name on public\.divisions/)
    // No existing row is changed.
    const outsideFunctions = sql.replace(/\$(function)?\$[\s\S]*?\$\1\$/g, '')
    expect(outsideFunctions).not.toMatch(/\b(update|delete\s+from|insert\s+into)\s+public\.(departments|divisions)\b/i)
  })

  it('reads the latest definitions (not an older migration)', () => {
    expect(latestDefinition('save_division').file).toMatch(/20261208160000_unique_unit_name\.sql$/)
    expect(latestDefinition('save_department').file).toMatch(/20261208160000_unique_unit_name\.sql$/)
  })
})
