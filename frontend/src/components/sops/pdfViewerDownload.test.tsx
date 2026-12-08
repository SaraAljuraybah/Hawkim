import { afterEach, describe, expect, it, vi } from 'vitest'
import { renderToStaticMarkup } from 'react-dom/server'
import { withoutViewerToolbar } from '../../lib/pdfViewerUrl'

/*
 * The embedded PDF viewer of an SOP file: the browser's own toolbar (whose download button saves the file under the
 * storage object's name) is hidden, and where there is no inline viewer the named Download replaces "Open PDF".
 * Without `download` (the GVP guideline file) the viewer is unchanged.
 */

const fallback = { text: 'This browser can’t show the PDF here.', openPdf: 'Open PDF', newTabHint: '(opens in a new tab)' }
const url = 'https://storage.test/sign/sop-files/org/u/0c8f1e2a.pdf?token=t'

afterEach(() => { vi.unstubAllGlobals(); vi.resetModules() })

async function viewer(pdfViewerEnabled: boolean) {
  vi.stubGlobal('navigator', { pdfViewerEnabled })
  vi.resetModules()
  return (await import('./PdfViewer')).PdfViewer
}

describe('the PDF viewer of an SOP file', () => {
  it('hides the browser’s viewer toolbar (Chrome and Edge) without changing the signed link', async () => {
    const PdfViewer = await viewer(true)
    const html = renderToStaticMarkup(<PdfViewer url={url} title="SOP (PDF)" fallback={fallback} download={{ label: 'Download', onDownload: vi.fn() }} />)
    expect(html).toContain(`src="${url.replace(/&/g, '&amp;')}#toolbar=0&amp;navpanes=0"`)
  })

  it('without an inline viewer, offers the named Download instead of opening the file in a new tab', async () => {
    const PdfViewer = await viewer(false)
    const html = renderToStaticMarkup(<PdfViewer url={url} title="SOP (PDF)" fallback={fallback} download={{ label: 'Export PDF', onDownload: vi.fn() }} />)
    expect(html).toMatch(/<button type="button"[^>]*>.*Export PDF<\/button>/)
    expect(html).not.toContain('Open PDF')
    expect(html).not.toContain(url.replace(/&/g, '&amp;'))
  })

  it('is unchanged without `download` (the GVP guideline file)', async () => {
    let PdfViewer = await viewer(true)
    expect(renderToStaticMarkup(<PdfViewer url={url} title="GVP (PDF)" fallback={fallback} />)).toContain(`src="${url.replace(/&/g, '&amp;')}"`)
    PdfViewer = await viewer(false)
    expect(renderToStaticMarkup(<PdfViewer url={url} title="GVP (PDF)" fallback={fallback} />)).toContain('Open PDF')
  })
})

describe('withoutViewerToolbar', () => {
  it('adds the fragment once, never to a link that already has one', () => {
    expect(withoutViewerToolbar('/a.pdf')).toBe('/a.pdf#toolbar=0&navpanes=0')
    expect(withoutViewerToolbar('/a.pdf#page=2')).toBe('/a.pdf#page=2')
  })
})

describe('the version preview dialog', () => {
  it('has its own Download in the header, and the viewer without the browser’s toolbar', async () => {
    vi.stubGlobal('navigator', { pdfViewerEnabled: true })
    vi.resetModules()
    const { PreviewDialog } = await import('../workflow/PreviewDialog')
    const html = renderToStaticMarkup(<PreviewDialog title="v1" url={url} viewerTitle="SOP v1 (PDF)" closeLabel="Close" fallback={fallback}
      download={{ label: 'Download v1', onDownload: vi.fn() }} onClose={vi.fn()} />)
    expect(html).toMatch(/<button type="button" aria-label="Download v1"/)
    expect(html).toContain('#toolbar=0&amp;navpanes=0"')
  })
})
