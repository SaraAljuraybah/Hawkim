import { useRef, useState } from 'react'
import { flushSync } from 'react-dom'
import type { SopWorkflowContent } from '../../content/types'
import { SOP_FILE_MAX_BYTES } from '../../lib/fileLimits'
import { FileDropzone } from '../ui/FileDropzone'
import { FormDialog } from '../ui/FormDialog'

/** Same rules as Add SOP: one .docx or PDF file, up to SOP_FILE_MAX_BYTES. */
const FILE_EXTENSIONS = ['.docx', '.pdf']

interface FileDialogProps {
  content: SopWorkflowContent['dialogs']
  title: string
  description: string
  confirmLabel: string
  /** Saves the file; if it throws, the dialog stays open and says so. */
  onSubmit: (file: File) => void | Promise<void>
  /** A clearer message for a refusal it knows (e.g. a compliance check is running); otherwise the general one. */
  failureMessage?: (error: unknown) => string | undefined
  onClose: () => void
}

/** "Add SOP" for a new version: a dialog with the single-file picker (required). */
export function FileDialog({ content, title, description, confirmLabel, onSubmit, failureMessage, onClose }: FileDialogProps) {
  const [files, setFiles] = useState<File[]>([])
  const [error, setError] = useState<string>()
  const browseRef = useRef<HTMLButtonElement>(null)

  async function confirm() {
    if (files.length !== 1) {
      flushSync(() => setError(content.fileRequired))
      browseRef.current?.focus()
      return false
    }
    try {
      await onSubmit(files[0])
    } catch (failure) {
      flushSync(() => setError(failureMessage?.(failure) ?? content.uploadFailed))
      browseRef.current?.focus()
      return false
    }
  }

  return (
    <FormDialog
      open
      title={title}
      description={description}
      confirmLabel={confirmLabel}
      cancelLabel={content.cancel}
      onConfirm={confirm}
      onClose={onClose}
    >
      <FileDropzone
        files={files}
        onChange={(next) => {
          setFiles(next)
          if (next.length === 1) setError(undefined)
        }}
        extensions={FILE_EXTENSIONS}
        maxSizeBytes={SOP_FILE_MAX_BYTES}
        text={content.fileField}
        browseRef={browseRef}
        multiple={false}
        error={error}
      />
    </FormDialog>
  )
}
