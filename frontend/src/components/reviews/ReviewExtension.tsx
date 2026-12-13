import { useRef, useState } from 'react'
import { flushSync } from 'react-dom'
import { internalReviewEn } from '../../content/internalReview.en'
import type { InternalReviewerAssignment, InternalReviewRound, Sop } from '../../data/mock/types'
import { canRequestExtension, lastAnsweredExtension, openExtension, REVIEW_TEXT_MAX } from '../../lib/internalReview'
import { requestDeadline, ReviewExtensionError } from '../../lib/internalReviewStatus'
import { formatReviewDate } from '../../lib/format'
import { previewExtensionDate } from '../../lib/reviewDeadline'
import { addRiyadhWorkingDays, riyadhDate } from '../../lib/riyadhWorkingDays'
import { useSops } from '../../state/sopsContext'
import { Button } from '../ui/Button'
import { FormDialog } from '../ui/FormDialog'
import { TextAreaField } from '../ui/TextAreaField'
import { TextField } from '../ui/TextField'

const text = internalReviewEn.extension

interface Props {
  sop: Sop
  round: InternalReviewRound
  request: InternalReviewerAssignment
  /** After sending: the page's status message. */
  onComplete: (message: string) => void
}

/**
 * An accepted reviewer asks the main author for a later review deadline (PBI 31): a working day after
 * the current deadline and a reason, as request_review_extension checks. One open request at a time:
 * while it waits, it is shown instead of the button. The last answer is shown too (a rejection with the
 * author's justification).
 */
export function ReviewExtension({ sop, round, request, onComplete }: Props) {
  const store = useSops()
  const [dialogOpen, setDialogOpen] = useState(false)
  const [date, setDate] = useState('')
  const [reason, setReason] = useState('')
  const [dateError, setDateError] = useState('')
  const [reasonError, setReasonError] = useState('')
  const [failure, setFailure] = useState('')
  const dateRef = useRef<HTMLInputElement>(null)
  const reasonRef = useRef<HTMLTextAreaElement>(null)
  const triggerRef = useRef<HTMLButtonElement | null>(null)
  const current = requestDeadline(request)
  const open = openExtension(sop, round, request)
  const answered = lastAnsweredExtension(request)
  // An answer older than the open request is no longer news.
  const showAnswer = answered && !open
  const allowed = canRequestExtension(sop, round, request)
  if (!open && !showAnswer && !allowed) return null

  function start(trigger: HTMLButtonElement) {
    triggerRef.current = trigger
    setDate('')
    setReason('')
    setDateError('')
    setReasonError('')
    setFailure('')
    setDialogOpen(true)
  }
  function close() {
    setDialogOpen(false)
    requestAnimationFrame(() => { if (triggerRef.current?.isConnected) triggerRef.current.focus() })
  }
  async function send() {
    const problem = date ? previewExtensionDate(request, date).problem : undefined
    const nextDateError = !date ? text.dateRequired : problem ? text.problems[problem] : ''
    const nextReasonError = reason.trim() ? '' : text.reasonRequired
    if (nextDateError || nextReasonError) {
      // As the other justifications: the errors are on screen before focus moves to the first field.
      flushSync(() => { setDateError(nextDateError); setReasonError(nextReasonError) })
      if (nextDateError) dateRef.current?.focus()
      else reasonRef.current?.focus()
      return false
    }
    try {
      await store.requestReviewExtension(sop.id, request.id, date, reason)
      setDialogOpen(false)
      onComplete(text.sent)
    } catch (caught) {
      setFailure(caught instanceof ReviewExtensionError
        ? caught.problem === 'open' ? text.open : caught.problem === 'date' ? caught.message : text.closed
        : caught instanceof Error ? caught.message : text.failed)
      return false
    }
  }

  return <div className="mt-4 space-y-3 border-t border-beige pt-4">
    {open && <p className="text-sm text-maroon">{text.pending.replace('{date}', formatReviewDate(open.requestedDueAt))}</p>}
    {showAnswer && answered.status === 'rejected' && <div className="text-sm text-maroon">
      <p>{text.rejected.replace('{date}', formatReviewDate(answered.requestedDueAt))}</p>
      {answered.justification && <p className="mt-1 max-w-[75ch] whitespace-pre-wrap break-words">{text.justification.replace('{text}', answered.justification)}</p>}
    </div>}
    {showAnswer && answered.status === 'accepted' && current &&
      <p className="text-sm text-maroon">{text.accepted.replace('{date}', formatReviewDate(current.dueAt))}</p>}
    {allowed && <Button variant="secondary" onClick={(event) => start(event.currentTarget)}>{text.request}</Button>}
    {dialogOpen && current && <FormDialog open title={text.title} description={text.help.replace('{date}', formatReviewDate(current.dueAt))}
      confirmLabel={text.send} cancelLabel={text.cancel} onConfirm={send} onClose={close}>
      {failure && <p role="alert" className="text-sm text-status-rejected-fg">{failure}</p>}
      <TextField ref={dateRef} name="extensionDueDate" type="date" required label={text.date} hint={text.dateHint}
        min={addRiyadhWorkingDays(riyadhDate(new Date(current.dueAt)), 1)} value={date} error={dateError || undefined}
        onChange={(event) => { setDate(event.target.value); setDateError(''); setFailure('') }} />
      <TextAreaField ref={reasonRef} name="extensionReason" label={text.reason} required requiredMark rows={4} maxLength={REVIEW_TEXT_MAX}
        error={reasonError || undefined} value={reason} onChange={(event) => { setReason(event.target.value); setReasonError(''); setFailure('') }} />
    </FormDialog>}
  </div>
}
