import { useEffect, useId, useRef, type ReactNode } from 'react'
import { Download, X } from 'lucide-react'
import { DocxViewer } from '../sops/DocxViewer'
import { PdfViewer } from '../sops/PdfViewer'

interface PreviewDialogProps {
  /** Accessible name of the dialog (for screen readers only), e.g. "SOP-081 · v2". */
  title: string
  /** A line about the file, shown in the header: e.g. its name, when and by whom it was added. */
  meta?: ReactNode
  url: string
  /** Accessible name of the embedded viewer. */
  viewerTitle: string
  closeLabel: string
  fallback: { text: string; openPdf: string; newTabHint: string }
  /** For a Word file: shown with the Word preview instead of the PDF viewer (`viewerTitle` names it). */
  docx?: { fileKey: string; text: { loading: string; failed: string } }
  /**
   * Saves this version's file, named "<SOP title>_v<version>.<ext>" by the caller: a button in the header (and, without an
   * inline PDF viewer, in its place). The browser's own PDF toolbar is hidden, since it would save the file under the
   * storage object's name.
   */
  download?: { label: string; onDownload: () => void; busy?: boolean }
  /** Called whenever the dialog closes (Close, Escape or backdrop); the caller returns focus. */
  onClose: () => void
}

/**
 * A large modal with the PDF (or Word document) of one version, built on the native <dialog> like the
 * other dialogs: dims and inerts the page and closes on Escape. Focus starts on Close.
 */
export function PreviewDialog({ title, meta, url, viewerTitle, closeLabel, fallback, docx, download, onClose }: PreviewDialogProps) {
  const dialogRef = useRef<HTMLDialogElement>(null)
  const closeRef = useRef<HTMLButtonElement>(null)
  const titleId = useId()

  useEffect(() => {
    const dialog = dialogRef.current
    if (dialog && !dialog.open) {
      dialog.showModal()
      closeRef.current?.focus()
    }
  }, [])

  return (
    <dialog
      ref={dialogRef}
      aria-labelledby={titleId}
      onClose={onClose}
      // A click on the dimmed backdrop targets the <dialog> itself.
      onClick={(event) => event.target === dialogRef.current && dialogRef.current?.close()}
      className="m-auto max-h-[calc(100dvh-2rem)] w-[calc(100%-2rem)] max-w-5xl overflow-y-auto rounded-xl border border-beige bg-white p-0 shadow-xl backdrop:bg-maroon/40"
    >
      <div className="flex items-center justify-between gap-3 border-b border-beige px-5 py-3">
        <h2 id={titleId} className="sr-only">
          {title}
        </h2>
        <div className="min-w-0 break-words">{meta}</div>
        {download && (
          <button
            type="button"
            aria-label={download.label}
            title={download.label}
            disabled={download.busy}
            onClick={download.onDownload}
            className="ml-auto inline-flex size-9 shrink-0 items-center justify-center rounded-lg border border-beige text-maroon transition-colors hover:bg-beige disabled:opacity-60"
          >
            <Download aria-hidden="true" className="size-4" strokeWidth={2} />
          </button>
        )}
        <button
          ref={closeRef}
          type="button"
          aria-label={closeLabel}
          onClick={() => dialogRef.current?.close()}
          className="inline-flex size-9 shrink-0 items-center justify-center rounded-lg border border-beige text-maroon transition-colors hover:bg-beige"
        >
          <X aria-hidden="true" className="size-4" strokeWidth={2} />
        </button>
      </div>
      <div className="p-3 sm:p-4">
        {docx ? (
          <DocxViewer url={url} fileKey={docx.fileKey} label={viewerTitle} text={docx.text} />
        ) : (
          <PdfViewer url={url} title={viewerTitle} fallback={fallback} download={download} />
        )}
      </div>
    </dialog>
  )
}
