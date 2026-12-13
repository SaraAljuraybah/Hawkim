import { useRef, useState } from 'react'
import { flushSync } from 'react-dom'
import type { SopWorkflowContent } from '../../content/types'
import { ResponseNotAvailableError } from '../../lib/reviewRequestRows'
import { RESPONSE_MAX } from '../../lib/workflow'
import { FormDialog } from '../ui/FormDialog'
import { TextAreaField } from '../ui/TextAreaField'

interface ResponseDialogProps {
  content: SopWorkflowContent['dialogs']
  /** Who receives the response, e.g. "Noura Alqahtani (Reviewer)". */
  recipients: string
  /** Saves the response; if it throws, the dialog stays open and says so. */
  onSubmit: (text: string) => void | Promise<void>
  onClose: () => void
}

/**
 * Response: the author or a co-author replies to the latest round of comments, or to one reviewer. The field
 * works like the other justifications: required, trimmed, at most 1000 characters, checked on submit.
 */
export function ResponseDialog({ content, recipients, onSubmit, onClose }: ResponseDialogProps) {
  const text = content.response
  const [response, setResponse] = useState('')
  const [error, setError] = useState<string>()
  const fieldRef = useRef<HTMLTextAreaElement>(null)

  return (
    <FormDialog
      open
      title={text.title}
      description={text.description.replace('{names}', recipients)}
      confirmLabel={text.confirm}
      cancelLabel={content.cancel}
      onClose={onClose}
      onConfirm={async () => {
        if (!response.trim()) {
          flushSync(() => setError(text.required))
          fieldRef.current?.focus()
          return false
        }
        try {
          await onSubmit(response.trim())
        } catch (caught) {
          flushSync(() => setError(caught instanceof ResponseNotAvailableError ? text.unavailable : text.failed))
          fieldRef.current?.focus()
          return false
        }
      }}
    >
      <TextAreaField
        ref={fieldRef}
        name="response"
        rows={4}
        label={text.label}
        required
        requiredMark
        maxLength={RESPONSE_MAX}
        value={response}
        error={error}
        onChange={(event) => {
          setResponse(event.target.value)
          if (error) setError(undefined)
        }}
      />
    </FormDialog>
  )
}
