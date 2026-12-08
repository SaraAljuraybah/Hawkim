import { beforeEach, describe, expect, it, vi } from 'vitest'
import { ComplianceCheckRunningError } from '../lib/compliance'
import { SopDeleteError } from '../lib/mySops'
import { deleteSopVersion, uploadSopVersion } from './sops'

/* The database's refusal while a compliance check runs (20261208150000) reaches the page as its own error. */

const rpc = vi.fn()
const invoke = vi.fn()
vi.mock('./supabase', () => ({ supabase: () => ({ rpc, functions: { invoke } }) }))

const file = { storagePath: 'org/author/a.pdf', fileName: 'Signal Detection.pdf' }
beforeEach(() => vi.clearAllMocks())

describe('uploadSopVersion', () => {
  it('maps the refusal to ComplianceCheckRunningError', async () => {
    rpc.mockResolvedValue({ data: null, error: { code: '55006', message: 'compliance_check_running' } })
    await expect(uploadSopVersion('sop-1', file)).rejects.toBeInstanceOf(ComplianceCheckRunningError)
  })

  it('keeps any other error as it is', async () => {
    rpc.mockResolvedValue({ data: null, error: { code: '42501', message: 'Only the author or a co-author can upload a version' } })
    const error = await uploadSopVersion('sop-1', file).catch((failure: unknown) => failure)
    expect(error).not.toBeInstanceOf(ComplianceCheckRunningError)
    expect((error as Error).message).toBe('Only the author or a co-author can upload a version')
  })
})

describe('deleteSopVersion', () => {
  it('the version being checked: the Edge Function’s 409 check-running', async () => {
    invoke.mockResolvedValue({ data: null, error: { message: 'Edge Function returned a non-2xx status code',
      context: new Response(JSON.stringify({ error: 'check-running', message: 'compliance_check_running' }), { status: 409 }) } })
    const error = await deleteSopVersion('sop-1', '2').catch((failure: unknown) => failure)
    expect(error).toBeInstanceOf(SopDeleteError)
    expect((error as SopDeleteError).code).toBe('check-running')
  })
})
