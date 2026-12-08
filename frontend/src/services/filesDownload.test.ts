import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { downloadFileAs } from './files'

/* downloadFileAs: an SOP file is read through a plain signed link and saved under the name given, never the stored one. */

const bucket = { createSignedUrl: vi.fn() }
const saveBlobAs = vi.fn()
vi.mock('./supabase', () => ({ supabase: () => ({ storage: { from: () => bucket } }) }))
vi.mock('./organizationFolder', () => ({ organizationFolder: async () => 'org-medcare' }))
vi.mock('../lib/saveFile', () => ({ saveBlobAs: (...args: unknown[]) => saveBlobAs(...args) }))

const fetchMock = vi.fn()
beforeEach(() => {
  vi.clearAllMocks()
  vi.stubGlobal('fetch', fetchMock)
  bucket.createSignedUrl.mockResolvedValue({ data: { signedUrl: 'https://storage.test/sign/sop-files/org/u/0c8f1e2a.pdf?token=t' }, error: null })
  fetchMock.mockResolvedValue(new Response(new Blob(['%PDF'], { type: 'application/pdf' })))
})
afterEach(() => vi.unstubAllGlobals())

describe('downloadFileAs', () => {
  it('reads a stored file through a plain signed link and saves it under exactly the given name (Arabic and spaces kept)', async () => {
    await downloadFileAs({ storagePath: 'org/u/0c8f1e2a.pdf' }, 'إجراء كشف الإشارات_v1.pdf')
    // No ?download= name: the saved name never depends on the server's Content-Disposition header.
    expect(bucket.createSignedUrl).toHaveBeenCalledExactlyOnceWith('org/u/0c8f1e2a.pdf', 600, undefined)
    expect(fetchMock).toHaveBeenCalledExactlyOnceWith('https://storage.test/sign/sop-files/org/u/0c8f1e2a.pdf?token=t')
    const [blob, name] = saveBlobAs.mock.lastCall!
    expect(blob).toBeInstanceOf(Blob)
    expect(name).toBe('إجراء كشف الإشارات_v1.pdf')
  })

  it('saves a sample file (same-origin URL) the same way', async () => {
    await downloadFileAs({ fileUrl: '/sample-sops/SOP-078.pdf' }, 'Signal Detection_v2.pdf')
    expect(bucket.createSignedUrl).not.toHaveBeenCalled()
    expect(fetchMock).toHaveBeenCalledWith('/sample-sops/SOP-078.pdf')
    expect(saveBlobAs.mock.lastCall![1]).toBe('Signal Detection_v2.pdf')
  })

  it('fails, saving nothing, when the file can’t be read', async () => {
    fetchMock.mockResolvedValue(new Response('denied', { status: 403 }))
    await expect(downloadFileAs({ storagePath: 'org/u/x.pdf' }, 'A_v1.pdf')).rejects.toThrow(/403/)
    bucket.createSignedUrl.mockResolvedValue({ data: null, error: { message: 'Object not found' } })
    await expect(downloadFileAs({ storagePath: 'org/u/x.pdf' }, 'A_v1.pdf')).rejects.toThrow()
    await expect(downloadFileAs({}, 'A_v1.pdf')).rejects.toThrow()
    expect(saveBlobAs).not.toHaveBeenCalled()
  })
})
