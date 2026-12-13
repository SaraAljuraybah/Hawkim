import { useRef, useState } from 'react'
import { flushSync } from 'react-dom'
import { internalReviewEn } from '../../content/internalReview.en'
import type { InternalReviewerAssignment, Sop, SopComment } from '../../data/mock/types'
import { formatDateTime } from '../../lib/format'
import { REVIEW_TEXT_MAX, reviewerComments } from '../../lib/internalReview'
import { useSops } from '../../state/sopsContext'
import { Button } from '../ui/Button'
import { FormDialog } from '../ui/FormDialog'
import { TextAreaField } from '../ui/TextAreaField'

const text = internalReviewEn.reviewerComments
const TITLE_ID = 'reviewer-comments-title'

type Editing = { kind: 'add' } | { kind: 'edit'; comment: SopComment } | { kind: 'delete'; comment: SopComment }

/**
 * The reviewer's comments while their request is accepted (PBI 30): they add comments on the whole SOP,
 * and edit or delete their own. Only they see them until they complete or return the review; then
 * they're locked, and the main author and co-authors read them with the other comments. The field
 * works like every justification on the site: required, trimmed, at most 1000 characters, checked on
 * submit (the error is on screen before focus moves to the field).
 */
export function ReviewerComments({ sop, request }: { sop: Sop; request: InternalReviewerAssignment }) {
  const store = useSops()
  const comments = [...reviewerComments(sop, request)].sort((a, b) => a.createdAt.localeCompare(b.createdAt))
  const [editing, setEditing] = useState<Editing | null>(null)
  const [value, setValue] = useState('')
  const [fieldError, setFieldError] = useState('')
  const [error, setError] = useState('')
  const [message, setMessage] = useState('')
  const fieldRef = useRef<HTMLTextAreaElement>(null)
  const triggerRef = useRef<HTMLButtonElement | null>(null)

  function open(next: Editing, trigger: HTMLButtonElement) {
    triggerRef.current = trigger
    setValue(next.kind === 'edit' ? next.comment.text : '')
    setFieldError('')
    setError('')
    setMessage('')
    setEditing(next)
  }

  function close() {
    setEditing(null)
    // After a delete its buttons are gone: focus moves to the heading.
    requestAnimationFrame(() => {
      if (triggerRef.current?.isConnected) triggerRef.current.focus()
      else document.getElementById(TITLE_ID)?.focus()
    })
  }

  async function confirm() {
    if (!editing) return false
    if (editing.kind !== 'delete' && !value.trim()) {
      flushSync(() => setFieldError(text.required))
      fieldRef.current?.focus()
      return false
    }
    try {
      if (editing.kind === 'add') {
        await store.addReviewComment(sop.id, request.id, value.trim())
        setMessage(text.added)
      } else if (editing.kind === 'edit') {
        await store.editReviewComment(sop.id, editing.comment.id, value.trim())
        setMessage(text.saved)
      } else {
        await store.deleteReviewComment(sop.id, editing.comment.id)
        setMessage(text.deleted)
      }
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : text.required)
      return false
    }
  }

  const dialog = !editing ? undefined
    : editing.kind === 'add' ? { title: text.addTitle, confirm: text.add }
      : editing.kind === 'edit' ? { title: text.editTitle, confirm: text.save }
        : { title: text.deleteTitle, confirm: text.delete }

  return (
    <div className="mb-6 rounded-lg border border-beige p-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h3 id={TITLE_ID} tabIndex={-1} className="rounded-sm text-base font-semibold text-maroon focus:outline-none">{text.title}</h3>
        <Button size="sm" onClick={(event) => open({ kind: 'add' }, event.currentTarget)}>{text.add}</Button>
      </div>
      <p className="mt-1 text-sm text-text-gray">{text.help}</p>
      {/* Announced to screen readers only; the list itself shows the change. */}
      <div role="status" className="sr-only">{message}</div>
      {comments.length ? (
        <ul className="mt-4 space-y-3">
          {comments.map((comment) => {
            const date = formatDateTime(comment.createdAt)
            return (
              <li key={comment.id} className="rounded-lg border border-beige bg-white p-4">
                <p className="text-xs text-text-gray"><time dateTime={comment.createdAt}>{date}</time></p>
                <p className="mt-2 max-w-[75ch] text-sm leading-relaxed whitespace-pre-wrap break-words text-maroon">{comment.text}</p>
                <div className="mt-3 flex flex-wrap gap-2">
                  <Button size="sm" variant="secondary" aria-label={text.editFor.replace('{date}', date)}
                    onClick={(event) => open({ kind: 'edit', comment }, event.currentTarget)}>{text.edit}</Button>
                  <Button size="sm" variant="secondary" aria-label={text.deleteFor.replace('{date}', date)}
                    onClick={(event) => open({ kind: 'delete', comment }, event.currentTarget)}>{text.delete}</Button>
                </div>
              </li>
            )
          })}
        </ul>
      ) : <p className="mt-4 text-sm text-text-gray">{text.empty}</p>}
      {editing && dialog && (
        <FormDialog
          open
          title={dialog.title}
          description={editing.kind === 'delete' ? text.deleteHelp : undefined}
          confirmLabel={dialog.confirm}
          cancelLabel={text.cancel}
          confirmVariant={editing.kind === 'delete' ? 'danger' : 'primary'}
          busyLabel={editing.kind === 'delete' ? text.deleting : undefined}
          lockWhileBusy
          onConfirm={confirm}
          onClose={close}
        >
          {error && <p role="alert" className="text-sm text-status-rejected-fg">{error}</p>}
          {editing.kind !== 'delete' && (
            <TextAreaField
              ref={fieldRef}
              name="reviewComment"
              label={text.label}
              required
              requiredMark
              rows={4}
              maxLength={REVIEW_TEXT_MAX}
              error={fieldError || undefined}
              value={value}
              onChange={(event) => { setValue(event.target.value); setFieldError(''); setError('') }}
            />
          )}
        </FormDialog>
      )}
    </div>
  )
}
