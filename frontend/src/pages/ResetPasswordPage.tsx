import { useEffect, useRef, useState, type FormEvent } from 'react'
import { flushSync } from 'react-dom'
import { LoaderCircle } from 'lucide-react'
import { useLocation } from 'react-router-dom'
import { MessageScreen } from '../components/layout/MessageScreen'
import { Button } from '../components/ui/Button'
import { PageLoading } from '../components/ui/PageLoading'
import { PasswordField } from '../components/ui/PasswordField'
import { resetPasswordEn } from '../content/profile.en'
import { useDocumentTitle } from '../hooks/useDocumentTitle'
import { newPasswordProblems, PASSWORD_MIN_LENGTH } from '../lib/newPassword'
import { isForgotPasswordReset, profilePathFor } from '../lib/routes'
import { linkStage } from '../lib/invitations'
import { restoreSession, setNewPassword, type NewPasswordFailureReason } from '../services/auth'
import { useSession } from '../state/sessionContext'

const content = resetPasswordEn

/** The two password fields; `onSaved` runs once the new password is saved. */
export function NewPasswordForm({ onSaved, onExpired }: { onSaved: () => void | Promise<void>; onExpired: () => void }) {
  const [password, setPassword] = useState('')
  const [confirm, setConfirm] = useState('')
  const [errors, setErrors] = useState<{ password?: string; confirm?: string }>({})
  const [failure, setFailure] = useState('')
  const [saving, setSaving] = useState(false)
  const passwordRef = useRef<HTMLInputElement>(null)
  const confirmRef = useRef<HTMLInputElement>(null)

  useEffect(() => passwordRef.current?.focus(), [])

  function showErrors(next: { password?: string; confirm?: string }) {
    // Render the messages before moving focus, so screen readers announce them with the field.
    flushSync(() => setErrors(next))
    if (next.password) passwordRef.current?.focus()
    else if (next.confirm) confirmRef.current?.focus()
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (saving) return
    setFailure('')
    const problems = newPasswordProblems(password, confirm)
    if (problems.password || problems.confirm) {
      showErrors({
        password: problems.password && content.errors[problems.password === 'required' ? 'passwordRequired' : 'passwordTooShort'].replace('{min}', String(PASSWORD_MIN_LENGTH)),
        confirm: problems.confirm && content.errors[problems.confirm === 'required' ? 'confirmRequired' : 'mismatch'],
      })
      return
    }
    setSaving(true)
    const result = await setNewPassword(password)
    if (result.ok) {
      await onSaved()
      return
    }
    setSaving(false)
    const messages: Record<Exclude<NewPasswordFailureReason, 'expired' | 'weak-password' | 'same-password'>, string> = {
      'too-many-attempts': content.errors.tooManyAttempts,
      'not-connected': content.errors.notConnected,
      failed: content.errors.failed,
    }
    if (result.reason === 'expired') onExpired()
    else if (result.reason === 'weak-password') showErrors({ password: content.errors.weakPassword })
    else if (result.reason === 'same-password') showErrors({ password: content.errors.samePassword })
    else setFailure(messages[result.reason])
  }

  const eye = { showLabel: content.showPassword, hideLabel: content.hidePassword }
  return (
    <form noValidate onSubmit={submit} className="w-[min(24rem,calc(100vw-2rem))] space-y-5 text-left">
      {failure && <p role="alert" className="text-sm text-status-rejected-fg">{failure}</p>}
      <PasswordField ref={passwordRef} {...eye} name="newPassword" label={content.passwordLabel} autoComplete="new-password" required
        hint={content.passwordHint.replace('{min}', String(PASSWORD_MIN_LENGTH))} error={errors.password} value={password}
        onChange={(event) => { setPassword(event.target.value); setErrors((current) => ({ ...current, password: undefined })) }} />
      <PasswordField ref={confirmRef} {...eye} name="confirmPassword" label={content.confirmLabel} autoComplete="new-password" required
        error={errors.confirm} value={confirm}
        onChange={(event) => { setConfirm(event.target.value); setErrors((current) => ({ ...current, confirm: undefined })) }} />
      <Button type="submit" className="w-full" aria-disabled={saving || undefined}>
        {saving && <LoaderCircle aria-hidden="true" className="size-4 motion-safe:animate-spin" strokeWidth={1.75} />}
        {content.save}
      </Button>
    </form>
  )
}

type Stage = 'checking' | 'ready' | 'invalid' | 'cancelled' | 'saved' | 'saved-signed-out' | 'saved-forgot'
type SavedStage = Extract<Stage, 'saved' | 'saved-signed-out' | 'saved-forgot'>

/**
 * The button once the password is saved, and whether it ends the session first:
 * - Forgot password (`saved-forgot`): Sign In Again, which signs out of the recovery session and opens Sign In;
 * - a first-time link (invitation, Super Admin account ready), signed in: Go to Dashboard, as before;
 * - signed out (the session couldn't be restored): Sign In.
 */
export function passwordSavedAction(stage: SavedStage): { label: string; href: string; signsOut: boolean } {
  if (stage === 'saved-forgot') return { ...content.saved.signInAgain, signsOut: true }
  return { ...(stage === 'saved' ? content.saved.dashboard : content.saved.signIn), signsOut: false }
}

/**
 * Set New Password ("/reset-password"), opened from the recovery email. The Supabase client
 * doesn't read the address itself (see services/supabase.ts), so this page starts the recovery
 * session from the link, once, and removes the tokens from the address straight away.
 * An invitation's link also carries `?invitation=<reference>`: when an Admin cancelled that invitation,
 * the page says so (instead of the expired-link message) and never starts a session from it.
 * Forgot password's link carries `?reset=forgot` instead: once saved, the person isn't signed in here, and
 * Sign In Again ends the recovery session and opens Sign In. Every other link (invitations, the Super Admin's
 * account-ready email) keeps Go to Dashboard.
 */
export function ResetPasswordPage() {
  useDocumentTitle(content.pageTitle)
  const session = useSession()
  const [stage, setStage] = useState<Stage>('checking')
  const titleRef = useRef<HTMLHeadingElement>(null)
  const started = useRef(false)
  // Forgot password's link (?reset=forgot), read once when the page opens.
  const location = useLocation()
  const [forgot] = useState(() => isForgotPasswordReset(location.search))

  useEffect(() => {
    if (started.current) return
    started.current = true
    const { hash, pathname, search } = window.location
    window.history.replaceState(null, '', pathname + search)
    void linkStage(search, hash).then(setStage)
  }, [])

  // The page's content was replaced: move focus to the new heading.
  useEffect(() => {
    if (stage === 'invalid' || stage === 'cancelled' || stage === 'saved' || stage === 'saved-signed-out' || stage === 'saved-forgot') titleRef.current?.focus()
  }, [stage])

  async function saved() {
    // Forgot password: not signed in to the app with the recovery session; Sign In Again ends it.
    if (forgot) {
      setStage('saved-forgot')
      return
    }
    const user = await restoreSession()
    if (user) session.signIn(user)
    setStage(user ? 'saved' : 'saved-signed-out')
  }

  if (stage === 'checking') return <PageLoading fullScreen />
  if (stage === 'ready') {
    return (
      <MessageScreen title={content.title} text={content.text} logoAlt={content.logoAlt}>
        <NewPasswordForm onSaved={saved} onExpired={() => setStage('invalid')} />
      </MessageScreen>
    )
  }
  if (stage === 'invalid') {
    return (
      <MessageScreen titleRef={titleRef} title={content.invalid.title} text={content.invalid.text} logoAlt={content.logoAlt}>
        <Button to={profilePathFor(session.user)} size="lg">{content.invalid.action.label}</Button>
      </MessageScreen>
    )
  }
  if (stage === 'cancelled') {
    return (
      <MessageScreen titleRef={titleRef} title={content.cancelled.title} text={content.cancelled.text} logoAlt={content.logoAlt}>
        <Button to={content.cancelled.action.href} size="lg">{content.cancelled.action.label}</Button>
      </MessageScreen>
    )
  }
  const action = passwordSavedAction(stage)
  return (
    <MessageScreen titleRef={titleRef} title={content.saved.title} text={content.saved.text} logoAlt={content.logoAlt}>
      <Button to={action.href} size="lg" onClick={action.signsOut ? session.signOut : undefined}>{action.label}</Button>
    </MessageScreen>
  )
}
