import { resetPasswordEn as content } from '../content/profile.en'

/** Set New Password once the password is saved: signed in, signed out, or after a Forgot password reset. */
export type PasswordSavedStage = 'saved' | 'saved-signed-out' | 'saved-forgot'

/**
 * The button once the password is saved, and whether it ends the session first:
 * - Forgot password (`saved-forgot`): Sign In Again, which signs out of the recovery session and opens Sign In;
 * - a first-time link (invitation, Super Admin account ready), signed in: Go to Dashboard, as before;
 * - signed out (the session couldn't be restored): Sign In.
 */
export function passwordSavedAction(stage: PasswordSavedStage): { label: string; href: string; signsOut: boolean } {
  if (stage === 'saved-forgot') return { ...content.saved.signInAgain, signsOut: true }
  return { ...(stage === 'saved' ? content.saved.dashboard : content.saved.signIn), signsOut: false }
}
