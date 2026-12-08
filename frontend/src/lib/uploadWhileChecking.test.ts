import { describe, expect, it } from 'vitest'
import type { ComplianceCheck, Guideline, Sop } from '../data/mock/types'
import { ComplianceCheckRunningError, isComplianceCheckRunning, liveCheckRunning } from './compliance'
import { hasRunningCheck } from './mySops'
import { deleteVersion, deleteVersionBlocker, uploadVersion } from './workflow'

/*
 * No new SOP version while a compliance check is running (20261208150000_no_new_version_while_checking.sql):
 * the browser's rules, and the database functions they mirror.
 */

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
  return found[found.length - 1]
}
const MIGRATION = '20261208150000_no_new_version_while_checking.sql'

describe('the database (20261208150000)', () => {
  it('upload_sop_version: locks the SOP, checks who and when, then refuses while a check runs, before saving anything', () => {
    const { file, body } = latestDefinition('upload_sop_version')
    expect(file).toContain(MIGRATION)
    const lock = body.indexOf('for update')
    const permission = body.indexOf("errcode = 'insufficient_privilege'")
    const state = body.lastIndexOf("errcode = 'check_violation'")
    const running = body.indexOf('public.sop_check_running(p_sop_id, null)')
    const refusal = body.indexOf("raise exception 'compliance_check_running' using errcode = '55006'")
    const insert = body.indexOf('insert into public.sop_versions')
    expect([lock, permission, state, running, refusal, insert].every((at) => at > 0)).toBe(true)
    expect(lock < permission && permission < state && state < running && running < refusal && refusal < insert).toBe(true)
  })

  it('delete_sop_version: refuses to delete the version being checked (55006: the Edge Function answers check-running)', () => {
    const { file, body } = latestDefinition('delete_sop_version')
    expect(file).toContain(MIGRATION)
    const running = body.indexOf('public.sop_check_running(p_sop_id, p_version)')
    expect(running).toBeGreaterThan(body.indexOf("using errcode = 'insufficient_privilege'"))
    expect(running).toBeLessThan(body.indexOf('update public.sop_versions set deleted_at'))
    expect(body).toContain("raise exception 'compliance_check_running' using errcode = '55006'")
  })

  it('a lost or stuck check is closed as failed first, with the existing rules; neither helper can be called by a client', () => {
    const sql = plain(migrations[Object.keys(migrations).find((file) => file.endsWith(MIGRATION))!])
    const close = latestDefinition('close_stale_compliance_checks').body
    for (const rule of ["interval '5 minutes'", "interval '2 minutes'", "interval '30 minutes'", "? 'worker_seen'", "? 'claimed_at'", "'compliance-check-failed'"]) {
      expect(close).toContain(rule)
    }
    expect(latestDefinition('sop_check_running').body).toMatch(/perform public\.close_stale_compliance_checks\(p_sop_id\);[\s\S]*status = 'running'/)
    expect(sql).toContain('revoke all on function public.close_stale_compliance_checks(uuid) from public, anon, authenticated;')
    expect(sql).toContain('revoke all on function public.sop_check_running(uuid, integer) from public, anon, authenticated;')
    expect(sql).not.toMatch(/grant [^;]*(close_stale_compliance_checks|sop_check_running)/i)
  })

  it('the Edge Function already answers 55006 with check-running (no redeploy)', async () => {
    const fn = (import.meta.glob('../../../supabase/functions/delete-sop/index.ts', { query: '?raw', import: 'default', eager: true }) as Record<string, string>)
    expect(Object.values(fn)[0]).toMatch(/"55006":\s*\[409,\s*"check-running"\]/)
  })

  it('only the database’s own refusal is recognised', () => {
    expect(isComplianceCheckRunning({ code: '55006', message: 'compliance_check_running' })).toBe(true)
    expect(isComplianceCheckRunning({ code: '55006', message: 'This SOP can’t be deleted while a compliance check is running' })).toBe(false)
    expect(isComplianceCheckRunning({ code: '23514', message: 'compliance_check_running' })).toBe(false)
  })
})

const NOW = Date.parse('2026-12-08T10:00:00Z')
const minutesAgo = (minutes: number) => new Date(NOW - minutes * 60_000).toISOString()
const check = (overrides: Partial<ComplianceCheck> = {}): ComplianceCheck => ({
  id: 'c1', sopId: 'sop-1', version: '2', status: 'running', startedAt: minutesAgo(1), engine: 'hawkim',
  guideline: {} as Guideline, findings: [], ...overrides,
})
function sop(checks: ComplianceCheck[] = []): Sop {
  const version = (number: string) => ({ version: number, fileName: `v${number}.pdf`, fileType: 'pdf' as const, uploadedAt: '2026-12-01T08:00:00Z', uploadedById: 'author' })
  return {
    id: 'sop-1', code: 'SOP-001', title: 'Signal Detection', description: '', departmentId: 'home', authorId: 'author', coAuthorIds: ['coauthor'],
    status: 'draft', version: '2', lastUpdated: '2026-12-01', fileName: 'v2.pdf', fileType: 'pdf',
    versions: [version('1'), version('2')], reviewers: [], approvers: [], comments: [], timeline: [], complianceChecks: checks,
  }
}
const file = { fileName: 'v3.pdf', fileType: 'pdf' as const }

describe('the browser’s rules', () => {
  it('a running check (sample or checker) blocks a new version, for the author and co-authors', () => {
    const real = Date.now
    Date.now = () => NOW
    try {
      for (const running of [check(), check({ engine: 'sample' })]) {
        expect(() => uploadVersion(sop([running]), 'author', file)).toThrow(ComplianceCheckRunningError)
        expect(() => uploadVersion(sop([running]), 'coauthor', file)).toThrow(ComplianceCheckRunningError)
      }
    } finally { Date.now = real }
  })

  it('a finished, failed or left-behind check doesn’t (the database closes a left-behind one as failed first)', () => {
    const real = Date.now
    Date.now = () => NOW
    try {
      for (const done of [check({ status: 'completed' }), check({ status: 'failed' }), check({ engine: 'sample', startedAt: minutesAgo(6) }), check({ startedAt: minutesAgo(31) })]) {
        expect(uploadVersion(sop([done]), 'author', file).version).toBe('3')
      }
    } finally { Date.now = real }
  })

  it('Delete: only the version being checked is blocked while the check runs', () => {
    const real = Date.now
    Date.now = () => NOW
    try {
      const checking = sop([check({ version: '2' })])
      expect(deleteVersionBlocker(checking, 'author', '2')).toBe('check-running')
      expect(deleteVersionBlocker(checking, 'author', '1')).toBeUndefined()
      expect(() => deleteVersion(checking, 'author', '2')).toThrow(ComplianceCheckRunningError)
      expect(deleteVersionBlocker(sop([check({ version: '2', status: 'completed' })]), 'author', '2')).toBeUndefined()
    } finally { Date.now = real }
  })

  it('liveCheckRunning keeps the rule Delete SOP already used (hasRunningCheck)', () => {
    for (const item of [check(), check({ engine: 'sample', startedAt: minutesAgo(4) }), check({ engine: 'sample', startedAt: minutesAgo(6) }), check({ startedAt: minutesAgo(29) }), check({ startedAt: minutesAgo(31) })]) {
      expect(liveCheckRunning(sop([item]), undefined, NOW)).toBe(hasRunningCheck(sop([item]), NOW))
    }
    expect(liveCheckRunning(sop([check({ version: '1' })]), '2', NOW)).toBe(false)
  })
})
