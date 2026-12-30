import { useRef, useState } from 'react'
import { flushSync } from 'react-dom'
import { KeyRound } from 'lucide-react'
import { FormDialog } from '../ui/FormDialog'
import { NewPasswordFields } from '../ui/NewPasswordFields'
import { PasswordField } from '../ui/PasswordField'
import type { ProfileContent } from '../../content/types'
import { changePasswordProblems } from '../../lib/newPassword'
import { changePassword } from '../../services/auth'

type Field = 'current' | 'next' | 'confirm'
type Errors = Partial<Record<Field, string>>

const EMPTY: Record<Field, string> = { current: '', next: '', confirm: '' }
const FIELDS: readonly Field[] = ['current', 'next', 'confirm']

/**
 * Change Password from My Profile: current, new and confirmation fields. A field is checked when it loses
 * focus, then as the fields change (the new password against the current one, the confirmation against the
 * new one); Save checks all three. The new password and its confirmation are NewPasswordFields, with the password
 * rules checklist that updates as they type (Save stays enabled). The new
 * password is only saved once Supabase Auth confirms the current one (services/auth.ts); otherwise
 * nothing changes and the dialog says why. The typed passwords stay in this component's state and
 * are cleared whenever the dialog closes.
 */
export function ChangePasswordDialog({ open, content, onClose, onChanged }: {
  open: boolean
  content: ProfileContent['password']['dialog']
  onClose: () => void
  /** The password was changed; the dialog closes next. */
  onChanged: () => void
}) {
  const [values, setValues] = useState(EMPTY)
  const [errors, setErrors] = useState<Errors>({})
  const [touched, setTouched] = useState<Partial<Record<Field, boolean>>>({})
  const [failure, setFailure] = useState('')
  const currentRef = useRef<HTMLInputElement>(null)
  const nextRef = useRef<HTMLInputElement>(null)
  const confirmRef = useRef<HTMLInputElement>(null)
  const failureRef = useRef<HTMLDivElement>(null)
  const refs = { current: currentRef, next: nextRef, confirm: confirmRef }

  /** Each field's problem with these values (undefined: none). */
  function errorsFor(input: Record<Field, string>): Errors {
    const problems = changePasswordProblems(input.current, input.next, input.confirm)
    return {
      current: problems.current && content.errors.currentRequired,
      next:
        problems.password === 'required' ? content.errors.nextRequired
          : problems.password === 'rules' ? content.errors.rulesNotMet
            : problems.sameAsCurrent ? content.errors.sameAsCurrent
              : undefined,
      confirm: problems.confirm && content.errors[problems.confirm === 'required' ? 'confirmRequired' : 'mismatch'],
    }
  }

  /** Re-checks the fields already checked once (a field not yet left just loses its error, as before). */
  function change(field: Field, value: string) {
    const next = { ...values, [field]: value }
    const found = errorsFor(next)
    setValues(next)
    setErrors((current) => {
      const updated = { ...current, [field]: touched[field] ? found[field] : undefined }
      for (const other of FIELDS) if (other !== field && touched[other]) updated[other] = found[other]
      return updated
    })
    setFailure('')
  }

  function blur(field: Field) {
    setTouched((current) => ({ ...current, [field]: true }))
    setErrors((current) => ({ ...current, [field]: errorsFor(values)[field] }))
  }

  /** A field's error: rendered before moving focus, so screen readers announce it with the field. */
  function showFieldError(field: Field, message: string) {
    flushSync(() => setErrors((current) => ({ ...current, [field]: message })))
    refs[field].current?.focus()
  }

  async function save() {
    const next = errorsFor(values)
    setTouched({ current: true, next: true, confirm: true })
    const invalid = FIELDS.find((field) => next[field])
    if (invalid) {
      // Render the messages before moving focus, so screen readers announce them with the field.
      flushSync(() => {
        setErrors(next)
        setFailure('')
      })
      refs[invalid].current?.focus()
      return false
    }
    setFailure('')
    const result = await changePassword(values.current, values.next)
    if (result.ok) {
      onChanged()
      return true
    }
    if (result.reason === 'wrong-current') showFieldError('current', content.errors.currentIncorrect)
    else if (result.reason === 'same-password') showFieldError('next', content.errors.sameAsCurrent)
    else if (result.reason === 'weak-password') showFieldError('next', content.errors.weak)
    else if (result.reason === 'breached-password') showFieldError('next', content.errors.breached)
    else {
      const messages = {
        'too-many-attempts': content.errors.tooManyAttempts,
        'not-connected': content.errors.notConnected,
        expired: content.errors.sessionEnded,
        failed: content.errors.failed,
      }
      flushSync(() => setFailure(messages[result.reason as keyof typeof messages]))
      failureRef.current?.focus()
    }
    return false
  }

  function close() {
    setValues(EMPTY)
    setErrors({})
    setTouched({})
    setFailure('')
    onClose()
  }

  const eye = { showLabel: content.show, hideLabel: content.hide, required: true }
  return (
    <FormDialog
      open={open}
      icon={<KeyRound className="size-6" strokeWidth={1.75} />}
      title={content.title}
      confirmLabel={content.save}
      busyLabel={content.saving}
      lockWhileBusy
      cancelLabel={content.cancel}
      closeLabel={content.close}
      onConfirm={save}
      onClose={close}
    >
      <PasswordField ref={currentRef} {...eye} name="currentPassword" label={content.current} autoComplete="current-password"
        error={errors.current} value={values.current} onChange={(event) => change('current', event.target.value)}
        onBlur={() => blur('current')} />
      <NewPasswordFields passwordRef={nextRef} confirmRef={confirmRef} password={values.next} confirm={values.confirm}
        labels={{ password: content.next, confirm: content.confirm, show: content.show, hide: content.hide }}
        errors={{ password: errors.next, confirm: errors.confirm }}
        onPasswordChange={(value) => change('next', value)} onConfirmChange={(value) => change('confirm', value)}
        onPasswordBlur={() => blur('next')} onConfirmBlur={() => blur('confirm')} />
      {/* Stays mounted while the dialog is open, so a failure is announced; it also adds space above the buttons */}
      <div ref={failureRef} role="alert" tabIndex={-1} className="rounded-lg focus:outline-none">
        {failure && <p className="rounded-lg border border-status-rejected-fg/25 bg-status-rejected-bg px-3.5 py-2.5 text-sm font-medium text-status-rejected-fg">{failure}</p>}
      </div>
    </FormDialog>
  )
}
