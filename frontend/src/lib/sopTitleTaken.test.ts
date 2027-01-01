import { describe, expect, it } from 'vitest'
import servicesSource from '../services/sops.ts?raw'
import { isSopTitleTaken, sameSopTitle } from './sopTitle'

// Reads the migrations as text: the latest definition of each function is the one the database runs.
const migrations = import.meta.glob('../../../supabase/migrations/*.sql', { query: '?raw', import: 'default', eager: true }) as Record<string, string>
const plain = (text: string) => text.replace(/\r/g, '').replace(/--[^\n]*/g, '')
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
  // 20261231120000 only re-created some functions with their comments back: the same code (comments aside) as the
  // file before it, which stays the source. A different body there would still count as the latest.
  const code = (body: string) => body.slice(body.indexOf('('))
  while (found.length > 1 && found[found.length - 1].file.endsWith(RESTORED)
    && code(found[found.length - 1].body) === code(found[found.length - 2].body)) found.pop()
  return found[found.length - 1]
}
const RESTORED = '20261231120000_restore_function_comments.sql'

describe('SOP titles compared as the database does (sop_title_key, 20261208140000)', () => {
  it.each([
    ['Signal Detection', 'signal detection'],
    ['  Signal Detection  ', 'Signal Detection'],
    ['Signal   Detection', 'Signal Detection'],
    ['Signal \t Detection', 'SIGNAL DETECTION'],
  ])('%j and %j are the same title', (a, b) => expect(sameSopTitle(a, b)).toBe(true))

  it('tells different titles apart', () => {
    expect(sameSopTitle('Signal Detection', 'Signal Detections')).toBe(false)
    expect(sameSopTitle('Signal Detection', 'SignalDetection')).toBe(false)
  })

  it('recognises only the database’s own refusal', () => {
    expect(isSopTitleTaken({ code: '23505', message: 'sop_title_taken' })).toBe(true)
    expect(isSopTitleTaken({ code: '23514', message: 'sop_title_taken' })).toBe(false)
    expect(isSopTitleTaken({ code: '23505', message: 'duplicate key value violates unique constraint "sops_organization_id_code_key"' })).toBe(false)
  })
})

describe('the title refusal matches between the database and the app', () => {
  it.each(['create_sop', 'update_sop_details', 'guard_sop_title'])('%s raises sop_title_taken (23505) after taking the organization lock', (fn) => {
    const { file, body } = latestDefinition(fn)
    expect(file).toMatch(/20261208140000_unique_sop_title\.sql$/)
    expect(body).toMatch(/raise exception 'sop_title_taken' using errcode = '23505'/)
    expect(body.indexOf('lock_organization_changes')).toBeGreaterThan(-1)
    expect(body.indexOf('lock_organization_changes')).toBeLessThan(body.indexOf("'sop_title_taken'"))
  })

  it('update_sop_details takes the organization lock before locking the SOP row', () => {
    const { body } = latestDefinition('update_sop_details')
    expect(body.indexOf('lock_organization_changes')).toBeLessThan(body.indexOf('for update'))
  })

  it('a new version never writes the title, so it is never refused', () => {
    expect(latestDefinition('upload_sop_version').body).not.toMatch(/\btitle\b/)
  })

  it('both saves in the app turn the refusal into the Title message', () => {
    expect(servicesSource.match(/isSopTitleTaken\(error\) \? new SopTitleTakenError\(\)/g)).toHaveLength(2)
  })
})
