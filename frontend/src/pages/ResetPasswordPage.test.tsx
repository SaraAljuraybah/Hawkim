import { describe, expect, it, vi } from 'vitest'
import { renderToStaticMarkup } from 'react-dom/server'
import { MemoryRouter } from 'react-router-dom'
import { resetPasswordEn } from '../content/profile.en'
import { newPasswordProblems } from '../lib/newPassword'
import { FORGOT_PASSWORD_RESET_PATH, isForgotPasswordReset, profilePathFor, RESET_PASSWORD_PATH } from '../lib/routes'
import { NewPasswordForm, ResetPasswordPage } from './ResetPasswordPage'
import { passwordSavedAction } from '../lib/passwordSaved'

vi.mock('../services/auth', () => ({ restoreSession: vi.fn(), setNewPassword: vi.fn(), startPasswordRecovery: vi.fn() }))
vi.mock('../state/sessionContext', () => ({ useSession: () => ({ signIn: vi.fn() }) }))

describe('Set New Password', () => {
  it('waits for the recovery link before showing the form', () => {
    const html = renderToStaticMarkup(<MemoryRouter><ResetPasswordPage /></MemoryRouter>)
    expect(html).not.toContain('<form')
  })

  it('asks for the password twice, with labels, as new passwords', () => {
    const html = renderToStaticMarkup(<NewPasswordForm onSaved={() => {}} onExpired={() => {}} />)
    const inputs = html.match(/<input[^>]*>/g)!
    expect(inputs).toHaveLength(2)
    for (const input of inputs) {
      expect(input).toContain('type="password"')
      expect(input).toContain('autoComplete="new-password"')
      expect(html).toContain(`for="${input.match(/ id="([^"]+)"/)![1]}"`)
    }
    expect(html).toContain(`>${resetPasswordEn.passwordLabel}<`)
    expect(html).toContain(`>${resetPasswordEn.confirmLabel}<`)
    expect(html).toContain('At least 6 characters.')
  })

  it('checks that both passwords are there, long enough and match', () => {
    expect(newPasswordProblems('', '')).toEqual({ password: 'required', confirm: 'required' })
    expect(newPasswordProblems('short', 'short')).toEqual({ password: 'too-short' })
    expect(newPasswordProblems('long enough', 'different')).toEqual({ confirm: 'mismatch' })
    expect(newPasswordProblems('long enough', 'long enough')).toEqual({})
  })

  it('sends a new request to the person\'s own profile page', () => {
    expect(profilePathFor({ permissions: ['author'] })).toBe('/profile')
    expect(profilePathFor({ permissions: ['admin'] })).toBe('/admin/profile')
    expect(resetPasswordEn.invalid.action.label).toBe('Go to My Profile')
    expect(RESET_PASSWORD_PATH).toBe('/reset-password')
  })
})

describe('Password Changed: Forgot password vs first-time links (PBI 2)', () => {
  it('marks only the Forgot password link', () => {
    expect(FORGOT_PASSWORD_RESET_PATH).toBe('/reset-password?reset=forgot')
    expect(isForgotPasswordReset('?reset=forgot')).toBe(true)
    // Invitations (?invitation=) and the Super Admin's account-ready email (no query) are first-time links.
    expect(isForgotPasswordReset('?invitation=0f6c2c1e-1111-4222-8333-444455556666')).toBe(false)
    expect(isForgotPasswordReset('')).toBe(false)
  })

  it('after Forgot password: Sign In Again, which signs out first and opens Sign In', () => {
    expect(passwordSavedAction('saved-forgot')).toEqual({ label: 'Sign In Again', href: '/login', signsOut: true })
  })

  it('keeps the first-time set-password flow: Go to Dashboard (or Sign In when signed out), without signing out', () => {
    expect(passwordSavedAction('saved')).toEqual({ label: 'Go to Dashboard', href: '/dashboard', signsOut: false })
    expect(passwordSavedAction('saved-signed-out')).toEqual({ label: 'Sign In', href: '/login', signsOut: false })
  })
})
