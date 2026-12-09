import { describe, expect, it } from 'vitest'
import type { ComplianceCheck, Guideline, Sop } from '../data/mock/types'
import { deleteVersion, deleteVersionBlocker } from './workflow'

/*
 * Deleting a version or an SOP while a compliance check is running stops the check
 * (20261209120000_delete_while_checking.sql): the database functions, their rollback, and the browser's rules.
 */

const migrations = import.meta.glob('../../../supabase/migrations/*.sql', { query: '?raw', import: 'default', eager: true }) as Record<string, string>
const scripts = import.meta.glob('../../../supabase/scripts/rollback_delete_while_checking.sql', { query: '?raw', import: 'default', eager: true }) as Record<string, string>
const plain = (text: string) => text.replace(/\r/g, '').replace(/--[^\n]*/g, '')
const MIGRATION = '20261209120000_delete_while_checking.sql'
const fileText = (suffix: string) => plain(migrations[Object.keys(migrations).find((file) => file.endsWith(suffix))!])

/** The body of public.<name> in one SQL text (the first definition in it). */
function definitionIn(sql: string, name: string): string {
  const at = sql.search(new RegExp(`create\\s+(?:or\\s+replace\\s+)?function\\s+public\\.${name}\\s*\\(`, 'i'))
  if (at < 0) throw new Error(`public.${name} isn't defined here`)
  return sql.slice(at, at + sql.slice(at).search(/\nend;?\s*\$(?:function)?\$;/i))
}
/** The body of the last migration that (re)defines public.<name>, in file (timestamp) order. */
function latestDefinition(name: string): { file: string; body: string } {
  const files = Object.keys(migrations).sort().filter((file) =>
    new RegExp(`create\\s+(?:or\\s+replace\\s+)?function\\s+public\\.${name}\\s*\\(`, 'i').test(plain(migrations[file])))
  const file = files[files.length - 1]
  return { file, body: definitionIn(plain(migrations[file]), name) }
}
const squash = (text: string) => text.replace(/\s+/g, ' ').trim()

describe('the database (20261209120000)', () => {
  it('stops before changing anything if the live delete_sop_version or delete_sop differs from its latest migration', () => {
    const sql = fileText(MIGRATION)
    const guard = sql.indexOf('do $$')
    expect(guard).toBeGreaterThan(0)
    expect(guard).toBeLessThan(sql.indexOf('create function public.stop_compliance_checks'))
    expect(sql).toContain("is distinct from 'd3b2bfead4874a741e61fdb0904bc084'")
    expect(sql).toContain("is distinct from '638950fc23990175471fcd0fc813fe4d'")
  })

  it('stop_compliance_checks: the running check of that version ends as failed, with the usual timeline event; no client can call it', () => {
    const { file, body } = latestDefinition('stop_compliance_checks')
    expect(file).toContain(MIGRATION)
    expect(body).toContain("c.sop_id = p_sop_id and c.sop_version = p_version and c.status = 'running'")
    expect(body).toContain("set status = 'failed', completed_at = now()")
    expect(body).toContain("'The check was stopped because this version was deleted.'")
    expect(body).toContain("values (chk.sop_id, 'compliance-check-failed', chk.triggered_by, chk.sop_version)")
    const sql = fileText(MIGRATION)
    expect(sql).toContain('revoke all on function public.stop_compliance_checks(uuid, integer) from public, anon, authenticated;')
    expect(sql).not.toMatch(/grant [^;]*stop_compliance_checks/i)
  })

  it('delete_sop_version: deletes the version being checked and stops the check, after every other rule; still never the last version', () => {
    const { file, body } = latestDefinition('delete_sop_version')
    expect(file).toContain(MIGRATION)
    expect(body).not.toContain('55006')
    expect(body).not.toContain('sop_check_running')
    const stop = body.indexOf('perform public.stop_compliance_checks(p_sop_id, p_version);')
    expect(stop).toBeGreaterThan(body.indexOf("'At least one version must remain'"))
    expect(stop).toBeGreaterThan(body.indexOf('public.version_review_protected(p_sop_id, p_version)'))
    expect(stop).toBeLessThan(body.indexOf('update public.sop_versions set deleted_at'))
  })

  it('delete_sop: a running check no longer blocks it (the check is deleted with the SOP); the co-author who added the only version may delete it', () => {
    const { file, body } = latestDefinition('delete_sop')
    expect(file).toContain(MIGRATION)
    expect(body).not.toContain('object_in_use')
    expect(body).not.toMatch(/c\.status = 'running'/)
    expect(body).toContain('delete from public.compliance_checks where sop_id = sop.id;')
    expect(squash(body)).toContain(squash(`sop.author_id = p_actor_id
    or (public.is_co_author(sop.id, p_actor_id)
        and (select count(*) from public.sop_versions v where v.sop_id = sop.id and v.deleted_at is null) = 1
        and exists (select 1 from public.sop_versions v
                    where v.sop_id = sop.id and v.deleted_at is null and v.uploaded_by = p_actor_id))`))
    // Unchanged: the statuses, the justification and the withdrawn reviews.
    expect(body).toContain("sop.status not in ('draft', 'in-review', 'returned', 'in-approval')")
    expect(body).toContain('length(btrim(p_reason)) not between 1 and 1000')
    expect(body).toContain('insert into public.withdrawn_review_requests')
  })

  it('the checker can’t write a result for a stopped or deleted check (unchanged functions)', () => {
    expect(latestDefinition('complete_compliance_check').body).toMatch(/if not found then\s+raise exception[\s\S]*if chk\.status <> 'running' then\s+return;/)
    expect(latestDefinition('fail_compliance_check').body).toContain("if not found or chk.engine = 'sample' or chk.status <> 'running' then")
    expect(latestDefinition('compliance_check_alive').body).toContain("status = 'running'")
    expect(latestDefinition('finish_sample_check').body).toMatch(/if chk\.status <> 'running' then\s+return;/)
  })

  it('the rollback restores exactly the bodies the migration replaced, and drops the new function', () => {
    const rollback = plain(Object.values(scripts)[0])
    expect(squash(definitionIn(rollback, 'delete_sop_version'))).toBe(squash(definitionIn(fileText('20261208150000_no_new_version_while_checking.sql'), 'delete_sop_version')))
    expect(squash(definitionIn(rollback, 'delete_sop'))).toBe(squash(definitionIn(fileText('20261202120000_withdraw_review_requests_on_sop_delete.sql'), 'delete_sop')))
    expect(rollback).toContain('drop function public.stop_compliance_checks(uuid, integer);')
  })
})

const check = (overrides: Partial<ComplianceCheck> = {}): ComplianceCheck => ({
  id: 'c1', sopId: 'sop-1', version: '2', status: 'running', startedAt: new Date().toISOString(), engine: 'hawkim',
  guideline: {} as Guideline, findings: [], ...overrides,
})
function sop(checks: ComplianceCheck[]): Sop {
  const version = (number: string) => ({ version: number, fileName: `v${number}.pdf`, fileType: 'pdf' as const, uploadedAt: '2026-12-01T08:00:00Z', uploadedById: 'author' })
  return {
    id: 'sop-1', code: 'SOP-001', title: 'Signal Detection', description: '', departmentId: 'home', authorId: 'author', coAuthorIds: ['coauthor'],
    status: 'draft', version: '2', lastUpdated: '2026-12-01', fileName: 'v2.pdf', fileType: 'pdf',
    versions: [version('1'), version('2')], reviewers: [], approvers: [], comments: [], timeline: [], complianceChecks: checks,
  }
}

describe('the browser’s rules', () => {
  it('a running check doesn’t block deleting its version', () => {
    for (const running of [check(), check({ engine: 'sample' })]) {
      const checking = sop([running])
      expect(deleteVersionBlocker(checking, 'author', '2')).toBeUndefined()
      expect(deleteVersion(checking, 'author', '2').versions.find((item) => item.version === '2')?.deletedAt).toBeDefined()
    }
  })
})
