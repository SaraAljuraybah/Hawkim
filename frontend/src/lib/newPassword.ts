/**
 * The password rules, in one place: Set New Password (first password from an invitation, and Forgot password)
 * and Change Password both use them, through components/ui/NewPasswordFields.tsx.
 *
 * They match Supabase Auth's `lower_upper_letters_digits_symbols` with a minimum length of 8
 * (supabase/config.toml). The browser can't read the hosted project's settings, so a password the server still
 * refuses comes back as a 'weak-password' (or 'breached-password') failure.
 */

export const PASSWORD_MIN_LENGTH = 8

/**
 * The special characters, exactly as Supabase Auth checks them (its `symbols` set), so the page and the server
 * always agree. A space, an accented letter or an Arabic letter is not one.
 */
export const PASSWORD_SYMBOLS = '!@#$%^&*()_+-=[]{};\'\\:"|<>?,./`~'

export type PasswordRule = 'length' | 'upper' | 'lower' | 'number' | 'special'

/** The rules in the order the checklist shows them. */
export const PASSWORD_RULES: readonly PasswordRule[] = ['length', 'upper', 'lower', 'number', 'special']

/** Whether the password meets each rule. Length counts characters, not bytes. */
export function passwordRuleResults(password: string): Record<PasswordRule, boolean> {
  return {
    length: [...password].length >= PASSWORD_MIN_LENGTH,
    upper: /[A-Z]/.test(password),
    lower: /[a-z]/.test(password),
    number: /[0-9]/.test(password),
    special: [...password].some((character) => PASSWORD_SYMBOLS.includes(character)),
  }
}

/** Whether the password meets all five rules. */
export function meetsPasswordRules(password: string): boolean {
  return PASSWORD_RULES.every((rule) => passwordRuleResults(password)[rule])
}

/** Whether the confirmation was typed and is the same as the password. */
export function passwordsMatch(password: string, confirm: string): boolean {
  return confirm !== '' && confirm === password
}

/** A line of the checklist: a rule (under the new password) or "Passwords match" (under the confirmation). */
export type ChecklistItem = PasswordRule | 'match'
export const CHECKLIST_ITEMS: readonly ChecklistItem[] = [...PASSWORD_RULES, 'match']

/** A line's state: met (green ✓), not met (red ✗), or not met yet (grey ○: nothing typed in its field). */
export type ChecklistState = 'met' | 'notMet' | 'notYet'

/** Every line's state for these two values. */
export function checklistStates(password: string, confirm: string): Record<ChecklistItem, ChecklistState> {
  const results = passwordRuleResults(password)
  const states = Object.fromEntries(PASSWORD_RULES.map((rule) => [rule, !password ? 'notYet' : results[rule] ? 'met' : 'notMet']))
  return { ...(states as Record<PasswordRule, ChecklistState>), match: !confirm ? 'notYet' : passwordsMatch(password, confirm) ? 'met' : 'notMet' }
}

/** The lines whose state changed between two moments (what the live region says, in the checklist's order). */
export function changedChecklistItems(before: Record<ChecklistItem, ChecklistState>, now: Record<ChecklistItem, ChecklistState>): ChecklistItem[] {
  return CHECKLIST_ITEMS.filter((item) => before[item] !== now[item])
}

export interface NewPasswordProblems {
  /** 'rules': one or more of the five rules isn't met (the checklist shows which). */
  password?: 'required' | 'rules'
  confirm?: 'required' | 'mismatch'
}

export interface ChangePasswordProblems extends NewPasswordProblems {
  current?: 'required'
  /** Shown on the new password. */
  sameAsCurrent?: true
}

/** What's wrong with the Change Password fields (current, new and confirmation), if anything. */
export function changePasswordProblems(current: string, next: string, confirm: string): ChangePasswordProblems {
  const problems: ChangePasswordProblems = { ...(!current ? { current: 'required' as const } : {}), ...newPasswordProblems(next, confirm) }
  if (current && !problems.password && next === current) problems.sameAsCurrent = true
  return problems
}

/** What's wrong with the two password fields, if anything. */
export function newPasswordProblems(password: string, confirm: string): NewPasswordProblems {
  return {
    ...(!password ? { password: 'required' as const } : !meetsPasswordRules(password) ? { password: 'rules' as const } : {}),
    ...(!confirm ? { confirm: 'required' as const } : confirm !== password ? { confirm: 'mismatch' as const } : {}),
  }
}
