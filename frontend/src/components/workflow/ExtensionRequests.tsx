import { useRef, useState } from 'react'
import { flushSync } from 'react-dom'
import { internalReviewEn } from '../../content/internalReview.en'
import type { InternalReviewerAssignment, ReviewExtensionRequest, Sop } from '../../data/mock/types'
import { openExtensions, REVIEW_TEXT_MAX } from '../../lib/internalReview'
import { requestDeadline, ReviewExtensionError } from '../../lib/internalReviewStatus'
import { formatReviewDate, formatReviewDateTime } from '../../lib/format'
import { useSops } from '../../state/sopsContext'
import { useUsers } from '../../state/usersContext'
import { Button } from '../ui/Button'
import { FormDialog } from '../ui/FormDialog'
import { TextAreaField } from '../ui/TextAreaField'

const text = internalReviewEn.extensions
const TITLE_ID = 'extension-requests-title'

type Answering = { kind: 'accept' | 'reject'; assignment: InternalReviewerAssignment; extension: ReviewExtensionRequest }

/**
 * The reviewers' open requests for a later review deadline on the current version (PBI 32). The main
 * author and co-authors see them; only the main author accepts (the deadline moves to the requested
 * date, as Edit Review Deadline moves it) or rejects, with a justification the reviewer reads.
 */
export function ExtensionRequests({ sop, canAnswer, onAnswered }: { sop: Sop; canAnswer: boolean; onAnswered: (message: string) => void }) {
  const store = useSops()
  const { nameOf } = useUsers()
  const [answering, setAnswering] = useState<Answering | null>(null)
  const [justification, setJustification] = useState('')
  const [fieldError, setFieldError] = useState('')
  const [failure, setFailure] = useState('')
  const fieldRef = useRef<HTMLTextAreaElement>(null)
  const triggerRef = useRef<HTMLButtonElement | null>(null)
  const open = openExtensions(sop)
  if (!open.length) return null

  function start(next: Answering, trigger: HTMLButtonElement) {
    triggerRef.current = trigger
    setJustification('')
    setFieldError('')
    setFailure('')
    setAnswering(next)
  }
  function close() {
    setAnswering(null)
    // Once answered, the request is gone from the list: focus moves to the heading.
    requestAnimationFrame(() => {
      if (triggerRef.current?.isConnected) triggerRef.current.focus()
      else document.getElementById(TITLE_ID)?.focus()
    })
  }
  async function confirm() {
    if (!answering) return false
    const name = nameOf(answering.assignment.userId)
    if (answering.kind === 'reject' && !justification.trim()) {
      flushSync(() => setFieldError(text.justificationRequired))
      fieldRef.current?.focus()
      return false
    }
    try {
      if (answering.kind === 'accept') {
        await store.acceptReviewExtension(sop.id, answering.extension.id)
        onAnswered(text.accepted.replace('{name}', name))
      } else {
        await store.rejectReviewExtension(sop.id, answering.extension.id, justification)
        onAnswered(text.rejected.replace('{name}', name))
      }
    } catch (caught) {
      setFailure(caught instanceof ReviewExtensionError
        ? caught.problem === 'not-later' ? text.notLater : text.closed
        : caught instanceof Error ? caught.message : text.failed)
      return false
    }
  }

  const answeringName = answering ? nameOf(answering.assignment.userId) : ''
  const answeringCurrent = answering ? requestDeadline(answering.assignment)?.dueAt : undefined
  return <div className="mb-6 rounded-lg border border-beige p-4">
    <h3 id={TITLE_ID} tabIndex={-1} className="rounded-sm text-base font-semibold text-maroon focus:outline-none">{text.title}</h3>
    <ul className="mt-3 space-y-3">
      {open.map(({ assignment, extension }) => {
        const name = nameOf(assignment.userId)
        const current = requestDeadline(assignment)?.dueAt ?? extension.previousReviewDueAt
        return <li key={extension.id} className="rounded-lg border border-beige bg-white p-4">
          <p className="text-sm font-medium text-maroon">
            {text.line.replace('{name}', name).replace('{old}', formatReviewDate(current)).replace('{new}', formatReviewDate(extension.requestedDueAt))}
          </p>
          <p className="mt-1 max-w-[75ch] text-sm whitespace-pre-wrap break-words text-maroon">{text.reason.replace('{reason}', extension.reason)}</p>
          <p className="mt-1 text-xs text-text-gray"><time dateTime={extension.createdAt}>{text.sent.replace('{date}', formatReviewDateTime(extension.createdAt))}</time></p>
          {canAnswer && <div className="mt-3 flex flex-wrap gap-2">
            <Button size="sm" aria-label={text.acceptFor.replace('{name}', name)}
              onClick={(event) => start({ kind: 'accept', assignment, extension }, event.currentTarget)}>{text.accept}</Button>
            <Button size="sm" variant="secondary" aria-label={text.rejectFor.replace('{name}', name)}
              onClick={(event) => start({ kind: 'reject', assignment, extension }, event.currentTarget)}>{text.reject}</Button>
          </div>}
        </li>
      })}
    </ul>
    {answering && <FormDialog open
      title={answering.kind === 'accept' ? text.acceptTitle : text.rejectTitle}
      description={answering.kind === 'accept'
        ? text.acceptHelp.replace('{name}', answeringName).replace('{date}', formatReviewDate(answering.extension.requestedDueAt))
        : text.rejectHelp.replace('{name}', answeringName).replace('{date}', answeringCurrent ? formatReviewDate(answeringCurrent) : '')}
      confirmLabel={answering.kind === 'accept' ? text.accept : text.reject} cancelLabel={text.cancel}
      lockWhileBusy onConfirm={confirm} onClose={close}>
      {failure && <p role="alert" className="text-sm text-status-rejected-fg">{failure}</p>}
      {answering.kind === 'reject' && <TextAreaField ref={fieldRef} name="extensionJustification" label={text.justification} required requiredMark rows={4}
        maxLength={REVIEW_TEXT_MAX} error={fieldError || undefined} value={justification}
        onChange={(event) => { setJustification(event.target.value); setFieldError(''); setFailure('') }} />}
    </FormDialog>}
  </div>
}
