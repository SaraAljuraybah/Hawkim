/*
 * English content for My Profile, Set New Password and the password rules checklist.
 * Same pattern as the other content files — no hard-coded text in components.
 */

import type { PasswordRulesContent, ProfileContent, ResetPasswordContent } from './types'

export const profileEn: ProfileContent = {
  pageTitle: 'My Profile | Hawkim',
  adminPageTitle: 'My Profile · Admin Portal | Hawkim',
  title: 'My Profile',
  subtitle: 'View your account details and change your password.',
  fields: { name: 'Name', email: 'Email', phone: 'Phone Number', position: 'Position', division: 'Division', department: 'Department', roles: 'Permission', password: 'Password' },
  none: '—',
  password: {
    change: 'Change',
    changeLabel: 'Change Password',
    changed: 'Password changed.',
    dialog: {
      title: 'Change Password',
      current: 'Current Password',
      next: 'New Password',
      confirm: 'Confirm New Password',
      show: 'Show password',
      hide: 'Hide password',
      cancel: 'Cancel',
      save: 'Save',
      saving: 'Saving…',
      close: 'Close',
      errors: {
        currentRequired: 'Enter your current password.',
        currentIncorrect: 'Incorrect password.',
        nextRequired: 'Enter a new password.',
        rulesNotMet: 'Your new password doesn’t meet all the rules below.',
        confirmRequired: 'Enter your new password again.',
        mismatch: 'The passwords do not match.',
        sameAsCurrent: 'Choose a password different from your current one.',
        weak: 'This password doesn’t meet the password rules. Choose a stronger one.',
        breached: 'This password has appeared in a data breach. Choose a different one.',
        tooManyAttempts: 'Too many attempts right now. Please wait a while and try again.',
        notConnected: 'We could not connect. Check your connection and try again.',
        sessionEnded: 'Your session has ended. Sign in again to change your password.',
        failed: 'Your password could not be saved. Please try again.',
      },
    },
  },
}

export const resetPasswordEn: ResetPasswordContent = {
  pageTitle: 'Set New Password | Hawkim',
  logoAlt: 'Hawkim',
  title: 'Set New Password',
  text: 'Enter your new password twice.',
  passwordLabel: 'New Password',
  confirmLabel: 'Confirm New Password',
  showPassword: 'Show password',
  hidePassword: 'Hide password',
  save: 'Save Password',
  errors: {
    passwordRequired: 'Enter a new password.',
    passwordRulesNotMet: 'Your password doesn’t meet all the rules below.',
    confirmRequired: 'Enter your new password again.',
    mismatch: 'The passwords do not match.',
    weakPassword: 'This password doesn’t meet the password rules. Choose a stronger one.',
    breachedPassword: 'This password has appeared in a data breach. Choose a different one.',
    samePassword: 'Choose a password different from your current one.',
    tooManyAttempts: 'Too many attempts right now. Please wait a while and try again.',
    notConnected: 'We could not connect. Check your connection and try again.',
    failed: 'Your password could not be saved. Please try again.',
  },
  invalid: {
    title: 'This Link Can\'t Be Used',
    text: 'The link is invalid or has expired. Request a new one from your profile.',
    action: { label: 'Go to My Profile' },
  },
  cancelled: {
    title: 'This invitation has been cancelled.',
    text: 'Contact your organization’s Hawkim administrator if you need access.',
    action: { label: 'Go to Sign In', href: '/login' },
  },
  saved: {
    title: 'Password Changed',
    text: 'Your new password is saved.',
    dashboard: { label: 'Go to Dashboard', href: '/dashboard' },
    signIn: { label: 'Sign In', href: '/login' },
    /** After a Forgot password reset: ends the recovery session, then opens Sign In. */
    signInAgain: { label: 'Sign In Again', href: '/login' },
  },
}

/** The checklist under every new password (Set New Password and Change Password). */
export const passwordRulesEn: PasswordRulesContent = {
  listLabel: 'Password rules',
  rules: {
    length: 'At least {min} characters',
    upper: 'At least one uppercase letter (A–Z)',
    lower: 'At least one lowercase letter (a–z)',
    number: 'At least one number (0–9)',
    special: 'At least one special character, such as ! @ # $ % & *',
  },
  match: 'Passwords match',
  status: { met: 'Met', notMet: 'Not met', notYet: 'Not met yet' },
  announcement: '{status}: {rule}.',
}
