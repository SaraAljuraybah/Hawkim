import { afterEach, describe, expect, it, vi } from 'vitest'
import { saveBlobAs } from './saveFile'

/* saveBlobAs: the browser saves the file under exactly the download attribute of a blob: link of the page. */

afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks() })

function fakeDocument() {
  const link = { href: '', download: '', style: {} as Record<string, string>, click: vi.fn(), remove: vi.fn() }
  const doc = { createElement: vi.fn(() => link), body: { append: vi.fn() } }
  return { link, doc: doc as unknown as Document }
}

describe('saveBlobAs', () => {
  it.each([
    'إجراء كشف الإشارات_v1.pdf',
    'Signal Detection_v12.docx',
  ])('saves under %j exactly: no %%20 or other encoding', (name) => {
    vi.useFakeTimers()
    vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:https://tryhawkim.com/9b2d')
    const revoke = vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => {})
    const { link, doc } = fakeDocument()
    saveBlobAs(new Blob(['%PDF']), name, doc)
    expect(link.download).toBe(name)
    expect(link.download).not.toMatch(/%[0-9A-F]{2}/i)
    expect(link.href).toBe('blob:https://tryhawkim.com/9b2d')
    expect(link.click).toHaveBeenCalledOnce()
    expect(link.remove).toHaveBeenCalledOnce()
    // The blob stays readable a while after the click (Safari), then is released.
    expect(revoke).not.toHaveBeenCalled()
    vi.advanceTimersByTime(60_000)
    expect(revoke).toHaveBeenCalledExactlyOnceWith('blob:https://tryhawkim.com/9b2d')
  })
})
