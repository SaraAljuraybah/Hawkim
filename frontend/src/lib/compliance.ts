import { SAMPLE_FINDINGS } from '../data/mock/compliance'
import {
  SYSTEM_ACTOR,
  type ComplianceCheck,
  type Department,
  type ComplianceResult,
  type Finding,
  type Guideline,
  type Sop,
} from '../data/mock/types'

/*
 * Compliance checks (PBI 4, 5, 29) as pure functions, like lib/workflow.ts.
 * The SAMPLE engine: a check is "running" for about 3 seconds (the store's
 * timer), then completes with the same sample findings for every SOP.
 * TODO: Replace the sample engine with the compliance service API.
 */

/** How long a sample check stays "running". */
export const SAMPLE_CHECK_DURATION_MS = 3000

/** While a check of the compliance service runs, the SOP is read again this often. */
export const SERVICE_CHECK_POLL_MS = 5000

/** Stop reading again after this long (the database fails such a check after 30 minutes). */
export const SERVICE_CHECK_WATCH_MS = 35 * 60 * 1000

/** The database refused a check because this version already has a completed one (this tab didn't know yet). */
export class CheckAlreadyCompletedError extends Error {}

/** Which message explains why a check didn't start. */
export type CheckStartFailure =
  | 'checkAlreadyCompleted'
  | 'checkAlreadyRunning'
  | 'checkNotAllowed'
  | 'checkWrongStatus'
  | 'checkNotRequired'
  | 'checkNoGuideline'
  | 'checkNoConnection'
  | 'checkStartFailed'

/**
 * Why a compliance check couldn't be started, as the key of its message: the database's reason
 * (start_compliance_check), the browser's lost connection, or the general message.
 */
export function checkStartFailure(error: unknown): CheckStartFailure {
  if (error instanceof CheckAlreadyCompletedError) return 'checkAlreadyCompleted'
  const message = error instanceof Error ? error.message : String(error)
  if (/already running/i.test(message)) return 'checkAlreadyRunning'
  if (/only the main author/i.test(message)) return 'checkNotAllowed'
  if (/can.t be run while the SOP is/i.test(message)) return 'checkWrongStatus'
  if (/only for SOPs of departments/i.test(message)) return 'checkNotRequired'
  if (/no guideline is available/i.test(message)) return 'checkNoGuideline'
  if (/failed to fetch|networkerror|network request failed|load failed/i.test(message)) return 'checkNoConnection'
  return 'checkStartFailed'
}

/** Result order for sorting and filters: problems first. */
export const RESULT_ORDER: ComplianceResult[] = ['conflict', 'not-addressed', 'partial', 'compliant']

let counter = 0
function newId(prefix: string) {
  counter += 1
  return `${prefix}-${Date.now().toString(36)}-${counter}`
}

// ---------- Reading checks ----------

/**
 * The GVP guideline applies to the SOP's department (Pharmacovigilance): only then can it
 * be checked, and it needs a completed check before review. Other SOPs have no check.
 */
export function checkRequired(sop: Pick<Sop, 'departmentId'>, departments: Pick<Department, 'id' | 'requiresComplianceCheck'>[]): boolean {
  return !!departments.find((department) => department.id === sop.departmentId)?.requiresComplianceCheck
}

/** The newest check for the SOP's current version (running, completed or failed), if any. */
export function currentCheck(sop: Sop): ComplianceCheck | undefined {
  return [...sop.complianceChecks].reverse().find((check) => check.version === sop.version)
}

/**
 * Submit and Resubmit need a completed check of the SOP's current version against the
 * CURRENT guideline version (PBI 20, 29). The check doesn't have to pass. Never true while the
 * organization has no current guideline (`guidelineVersion` undefined): nothing can be checked yet.
 */
export function hasCurrentCheck(sop: Sop, guidelineVersion: string | undefined): boolean {
  const check = currentCheck(sop)
  return guidelineVersion !== undefined && check?.status === 'completed' && check.guideline.version === guidelineVersion
}

/** Results from the sample engine (in-memory checks have no engine and are samples too). */
export function isSampleCheck(check: Pick<ComplianceCheck, 'engine'>): boolean {
  return !check.engine || check.engine === 'sample'
}

/**
 * The version's completed check is a sample result from the database: while the compliance
 * service is online, the database lets it be checked again to get a real result (if the
 * service is offline, it refuses with "already completed").
 */
export function canReplaceSampleResult(sop: Sop): boolean {
  const check = currentCheck(sop)
  return check?.status === 'completed' && check.engine === 'sample'
}

export function isCheckRunning(sop: Sop): boolean {
  return sop.complianceChecks.some((check) => check.status === 'running')
}

/** Minutes after which a check still marked running was left behind, as in start_compliance_check and delete_sop. */
const LEFT_BEHIND_MINUTES = { sample: 5, service: 30 }

/**
 * A compliance check of the SOP (of `version`, when given) is really still running: one left behind doesn't count,
 * as the database closes it as failed first (close_stale_compliance_checks).
 */
export function liveCheckRunning(sop: Sop, version?: string, now = Date.now()): boolean {
  return sop.complianceChecks.some((check) => {
    if (check.status !== 'running' || (version !== undefined && check.version !== version)) return false
    const minutes = (check.engine ?? 'sample') === 'sample' ? LEFT_BEHIND_MINUTES.sample : LEFT_BEHIND_MINUTES.service
    return now - new Date(check.startedAt).getTime() < minutes * 60_000
  })
}

/** A new version (or deleting the version being checked) was refused: a compliance check of the SOP is running. */
export class ComplianceCheckRunningError extends Error {
  constructor() {
    super('compliance_check_running')
    this.name = 'ComplianceCheckRunningError'
  }
}

/** The database's refusal while a compliance check runs (upload_sop_version, 20261208150000), from a Supabase error. */
export const isComplianceCheckRunning = (error: { code?: string; message?: string }) =>
  error.code === '55006' && error.message === 'compliance_check_running'

/**
 * The newest completed check of each version, newest version first (the saved reports).
 * Reports of deleted versions are no longer listed.
 */
export function latestCompletedChecksByVersion(sop: Sop): ComplianceCheck[] {
  const deleted = new Set(sop.versions.filter((version) => version.deletedAt).map((version) => version.version))
  const byVersion = new Map<string, ComplianceCheck>()
  for (const check of sop.complianceChecks) {
    if (check.status === 'completed' && !deleted.has(check.version)) byVersion.set(check.version, check)
  }
  return [...byVersion.values()].sort((a, b) => Number(b.version) - Number(a.version))
}

/** Number of findings per result. */
export function countResults(check: ComplianceCheck): Record<ComplianceResult, number> {
  const counts: Record<ComplianceResult, number> = { compliant: 0, partial: 0, conflict: 0, 'not-addressed': 0 }
  for (const finding of check.findings) counts[finding.result] += 1
  return counts
}

/** Conflict first, then Not addressed, Partially compliant and Compliant. */
export function sortFindings(findings: Finding[]): Finding[] {
  return [...findings].sort((a, b) => RESULT_ORDER.indexOf(a.result) - RESULT_ORDER.indexOf(b.result))
}

// ---------- Running checks (sample engine) ----------

/**
 * What started a check: someone pressing "Compliance Check for Current Version". Checks
 * never start on their own (not after an upload either).
 */
export type CheckTrigger = { manualBy: string }

/**
 * Starts a check of the SOP's current version against `guideline` (the current GVP
 * version, which the report keeps), recording who ran it. Only one check runs at a
 * time: a run is refused while one is running.
 */
export function startCheck(sop: Sop, guideline: Guideline, trigger: CheckTrigger): { sop: Sop; checkId: string } {
  if (isCheckRunning(sop)) throw new Error('A compliance check is already running')
  const check: ComplianceCheck = {
    id: newId('chk'),
    sopId: sop.id,
    version: sop.version,
    status: 'running',
    startedAt: new Date().toISOString(),
    triggeredById: trigger.manualBy,
    guideline,
    findings: [],
  }
  return { sop: { ...sop, complianceChecks: [...sop.complianceChecks, check] }, checkId: check.id }
}

/** Ends a running check as completed (with the sample findings) or failed; adds a timeline event by whoever ran it. */
function finishCheck(sop: Sop, checkId: string, outcome: 'completed' | 'failed'): Sop {
  const check = sop.complianceChecks.find((item) => item.id === checkId)
  // Already finished (e.g. failed from the demo panel before the timer ran): nothing to do.
  if (!check || check.status !== 'running') return sop
  const completedAt = new Date().toISOString()
  const findings =
    outcome === 'completed' ? SAMPLE_FINDINGS.map((finding, index) => ({ ...finding, id: `${checkId}-f${index + 1}` })) : []
  return {
    ...sop,
    complianceChecks: sop.complianceChecks.map((item) =>
      item.id === checkId ? { ...item, status: outcome, completedAt, findings } : item,
    ),
    timeline: [
      ...sop.timeline,
      {
        id: newId('evt'),
        type: outcome === 'completed' ? 'compliance-check-completed' : 'compliance-check-failed',
        actorId: check.triggeredById ?? SYSTEM_ACTOR,
        version: check.version,
        createdAt: completedAt,
      },
    ],
  }
}

export function completeCheck(sop: Sop, checkId: string): Sop {
  return finishCheck(sop, checkId, 'completed')
}

/** DEVELOPMENT ONLY (demo panel's "Make the next compliance check fail"): a check that couldn't be completed. */
export function failCheck(sop: Sop, checkId: string): Sop {
  return finishCheck(sop, checkId, 'failed')
}

// ---------- Report details (the compliance report page) ----------

/** A finding with its number in the report ("F-01"), in report order (problems first). */
export interface NumberedFinding extends Finding {
  number: string
}

const pad2 = (n: number) => String(n).padStart(2, '0')

/** Findings in report order, numbered F-01, F-02… (the numbers don't change with the filter). */
export function numberedFindings(check: ComplianceCheck): NumberedFinding[] {
  return sortFindings(check.findings).map((finding, index) => ({ ...finding, number: `F-${pad2(index + 1)}` }))
}

/** e.g. "CR-SOP-078-v3-01": SOP code, version, and the run number for that version (failed runs included). */
export function reportId(sop: Sop, check: ComplianceCheck): string {
  const run = sop.complianceChecks.filter((item) => item.version === check.version).findIndex((item) => item.id === check.id) + 1
  return `CR-${sop.code}-v${check.version}-${pad2(run)}`
}

/** Compliance score: compliant findings ÷ all findings, as a whole percentage. */
export function complianceScore(check: ComplianceCheck): number {
  if (check.findings.length === 0) return 0
  return Math.round((countResults(check).compliant / check.findings.length) * 100)
}

// ---------- Executive summary ----------

/**
 * The report's verdict, from the findings (not from score thresholds): any conflict
 * means action is required; otherwise anything partial or not addressed needs improvement.
 */
export type Verdict = 'fully-compliant' | 'needs-improvement' | 'action-required'

export function verdictOf(check: ComplianceCheck): Verdict {
  const counts = countResults(check)
  if (counts.conflict > 0) return 'action-required'
  if (counts.partial > 0 || counts['not-addressed'] > 0) return 'needs-improvement'
  return 'fully-compliant'
}
