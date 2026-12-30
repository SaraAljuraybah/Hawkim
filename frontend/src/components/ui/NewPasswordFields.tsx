import { useEffect, useId, useRef, useState, type Ref } from 'react'
import { Check, Circle, X } from 'lucide-react'
import { passwordRulesEn as content } from '../../content/profile.en'
import {
  changedChecklistItems,
  checklistStates,
  PASSWORD_MIN_LENGTH,
  PASSWORD_RULES,
  type ChecklistItem,
  type ChecklistState,
} from '../../lib/newPassword'
import { PasswordField } from './PasswordField'

/** How long typing must pause before the live region says which lines changed. */
const ANNOUNCE_DELAY_MS = 1000

const ICONS = { met: Check, notMet: X, notYet: Circle }
/** Status tokens; on white and on off-white all three meet WCAG AA for small text (6.7:1 or more). */
const COLORS = { met: 'text-status-approved-fg', notMet: 'text-status-rejected-fg', notYet: 'text-text-gray' }

/** The text of a checklist line. */
function itemText(item: ChecklistItem): string {
  return item === 'match' ? content.match : content.rules[item].replace('{min}', String(PASSWORD_MIN_LENGTH))
}

function ChecklistLine({ id, item, state }: { id?: string; item: ChecklistItem; state: ChecklistState }) {
  const Icon = ICONS[state]
  return (
    <li id={id} data-state={state} className={`flex items-start gap-2 text-sm ${COLORS[state]}`}>
      <Icon aria-hidden="true" className="mt-0.5 size-4 shrink-0" strokeWidth={2} />
      {/* The state is also written out (for screen readers), so it never relies on colour or the icon alone. */}
      <span><span className="sr-only">{content.status[state]}: </span>{itemText(item)}</span>
    </li>
  )
}

export interface NewPasswordFieldsProps {
  password: string
  confirm: string
  onPasswordChange: (value: string) => void
  onConfirmChange: (value: string) => void
  onPasswordBlur?: () => void
  onConfirmBlur?: () => void
  passwordRef?: Ref<HTMLInputElement>
  confirmRef?: Ref<HTMLInputElement>
  /** The two labels and the eye button's accessible names (from the form's content file). */
  labels: { password: string; confirm: string; show: string; hide: string }
  /** Errors shown on Save (or from the server), under each field. */
  errors?: { password?: string; confirm?: string }
}

/**
 * The new password and its confirmation, used everywhere a password is set (Set New Password for the first
 * password and for Forgot password, and Change Password). Both are hidden by default, with the show/hide button.
 * Under the new password, the five rules (lib/newPassword.ts); under the confirmation, "Passwords match". Each line
 * shows its state with an icon, a colour and (for screen readers) a word, and updates as the person types; it stays
 * grey ("not met yet") while its field is empty. One polite live region says only the lines that changed, once
 * typing pauses. The form keeps Save enabled and checks everything on Save.
 */
export function NewPasswordFields({
  password, confirm, onPasswordChange, onConfirmChange, onPasswordBlur, onConfirmBlur, passwordRef, confirmRef, labels, errors = {},
}: NewPasswordFieldsProps) {
  const rulesId = `${useId()}-rules`
  const matchId = `${useId()}-match`
  const states = checklistStates(password, confirm)

  // The live region: after a pause in typing, the lines whose state changed since the last announcement.
  const [announcement, setAnnouncement] = useState('')
  const announced = useRef(checklistStates('', ''))
  useEffect(() => {
    const timer = window.setTimeout(() => {
      const now = checklistStates(password, confirm)
      const changed = changedChecklistItems(announced.current, now)
      announced.current = now
      if (changed.length) {
        setAnnouncement(changed.map((item) => content.announcement.replace('{status}', content.status[now[item]]).replace('{rule}', itemText(item))).join(' '))
      }
    }, ANNOUNCE_DELAY_MS)
    return () => window.clearTimeout(timer)
  }, [password, confirm])

  const eye = { showLabel: labels.show, hideLabel: labels.hide, required: true }
  return (
    <>
      <div>
        <PasswordField ref={passwordRef} {...eye} name="newPassword" label={labels.password} autoComplete="new-password"
          aria-describedby={rulesId} error={errors.password} value={password}
          onChange={(event) => onPasswordChange(event.target.value)} onBlur={onPasswordBlur} />
        <ul id={rulesId} aria-label={content.listLabel} className="mt-2 space-y-1">
          {PASSWORD_RULES.map((rule) => <ChecklistLine key={rule} item={rule} state={states[rule]} />)}
        </ul>
      </div>
      <div>
        <PasswordField ref={confirmRef} {...eye} name="confirmPassword" label={labels.confirm} autoComplete="new-password"
          aria-describedby={matchId} error={errors.confirm} value={confirm}
          onChange={(event) => onConfirmChange(event.target.value)} onBlur={onConfirmBlur} />
        <ul className="mt-2">
          <ChecklistLine id={matchId} item="match" state={states.match} />
        </ul>
        {/* Screen readers only; inside this group so it adds no space to the form. */}
        <p aria-live="polite" className="sr-only">{announcement}</p>
      </div>
    </>
  )
}
