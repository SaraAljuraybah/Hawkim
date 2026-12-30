import { describe, expect, it } from 'vitest'
import configToml from '../../../supabase/config.toml?raw'
import {
  changedChecklistItems,
  changePasswordProblems,
  checklistStates,
  meetsPasswordRules,
  newPasswordProblems,
  PASSWORD_MIN_LENGTH,
  PASSWORD_RULES,
  PASSWORD_SYMBOLS,
  passwordRuleResults,
  passwordsMatch,
} from './newPassword'

const STRONG = 'Hawkim-2026'

describe('the password rules', () => {
  it('are five, in the checklist’s order, with at least 8 characters', () => {
    expect(PASSWORD_RULES).toEqual(['length', 'upper', 'lower', 'number', 'special'])
    expect(PASSWORD_MIN_LENGTH).toBe(8)
  })

  it('checks each rule on its own', () => {
    expect(passwordRuleResults('')).toEqual({ length: false, upper: false, lower: false, number: false, special: false })
    expect(passwordRuleResults(STRONG)).toEqual({ length: true, upper: true, lower: true, number: true, special: true })
    expect(passwordRuleResults('abcdefgh')).toEqual({ length: true, upper: false, lower: true, number: false, special: false })
    expect(passwordRuleResults('ABC')).toMatchObject({ upper: true, lower: false })
    expect(passwordRuleResults('123')).toMatchObject({ number: true, upper: false, lower: false })
    expect(passwordRuleResults('!')).toMatchObject({ special: true, length: false })
  })

  it('needs 8 characters: 7 is not enough', () => {
    expect(meetsPasswordRules('Hawk-26')).toBe(false)
    expect(meetsPasswordRules('Hawk-260')).toBe(true)
    // Characters, not bytes: an emoji counts as one.
    expect(passwordRuleResults('Aa1!😀😀😀').length).toBe(false)
  })

  it('counts only A–Z, a–z and 0–9 for the letter and number rules (as Supabase Auth)', () => {
    expect(passwordRuleResults('ÉÀ')).toMatchObject({ upper: false })
    expect(passwordRuleResults('éà')).toMatchObject({ lower: false })
    expect(passwordRuleResults('٣')).toMatchObject({ number: false })
  })

  it('takes exactly Supabase Auth’s symbols as special characters', () => {
    expect(PASSWORD_SYMBOLS).toBe('!@#$%^&*()_+-=[]{};\'\\:"|<>?,./`~')
    for (const symbol of PASSWORD_SYMBOLS) expect(passwordRuleResults(`Abcdefg1${symbol}`).special, symbol).toBe(true)
    // Not a letter or number, but not one of Supabase's symbols: the server would refuse it, so the page does too.
    for (const other of [' ', '€', '£', '§', '؟', 'é', 'ب', '\t']) expect(passwordRuleResults(`Abcdefg1${other}`).special, JSON.stringify(other)).toBe(false)
  })

  it('match the local Supabase Auth settings (supabase/config.toml)', () => {
    expect(configToml).toMatch(/^minimum_password_length = 8\r?$/m)
    expect(configToml).toMatch(/^password_requirements = "lower_upper_letters_digits_symbols"\r?$/m)
  })

  it('call two passwords matching only when the confirmation was typed and is the same', () => {
    expect(passwordsMatch(STRONG, STRONG)).toBe(true)
    expect(passwordsMatch(STRONG, `${STRONG} `)).toBe(false)
    expect(passwordsMatch('', '')).toBe(false)
  })
})

describe('the checklist', () => {
  it('stays "not met yet" while a field is empty, then shows met or not met', () => {
    expect(new Set(Object.values(checklistStates('', '')))).toEqual(new Set(['notYet']))
    expect(checklistStates('abc', '')).toEqual({ length: 'notMet', upper: 'notMet', lower: 'met', number: 'notMet', special: 'notMet', match: 'notYet' })
    expect(checklistStates(STRONG, 'Hawkim')).toMatchObject({ length: 'met', special: 'met', match: 'notMet' })
    expect(checklistStates(STRONG, STRONG).match).toBe('met')
    // A confirmation typed before the password: not met.
    expect(checklistStates('', 'x').match).toBe('notMet')
  })

  it('names only the lines that changed, in the checklist’s order (what the live region says)', () => {
    const start = checklistStates('', '')
    expect(changedChecklistItems(start, start)).toEqual([])
    expect(changedChecklistItems(start, checklistStates('a', ''))).toEqual(['length', 'upper', 'lower', 'number', 'special'])
    expect(changedChecklistItems(checklistStates('a', ''), checklistStates('ab', ''))).toEqual([])
    expect(changedChecklistItems(checklistStates('ab', ''), checklistStates('ab1', ''))).toEqual(['number'])
    expect(changedChecklistItems(checklistStates(STRONG, 'Hawkim-202'), checklistStates(STRONG, STRONG))).toEqual(['match'])
  })
})

describe('changePasswordProblems', () => {
  it('requires all three fields', () => {
    expect(changePasswordProblems('', '', '')).toEqual({ current: 'required', password: 'required', confirm: 'required' })
  })

  it('needs every rule and a matching confirmation', () => {
    for (const weak of ['Hawk-26', 'hawkim-2026', 'HAWKIM-2026', 'Hawkim-Hawk', 'Hawkim2026', 'Hawkim 2026']) {
      expect(changePasswordProblems('old-one', weak, weak), weak).toEqual({ password: 'rules' })
    }
    expect(changePasswordProblems('old-one', STRONG, 'Hawkim-2027')).toEqual({ confirm: 'mismatch' })
  })

  it('refuses a new password equal to the current one', () => {
    expect(changePasswordProblems(STRONG, STRONG, STRONG)).toEqual({ sameAsCurrent: true })
  })

  it('accepts a different, strong, confirmed password', () => {
    expect(changePasswordProblems('old-one', STRONG, STRONG)).toEqual({})
  })
})

describe('newPasswordProblems', () => {
  it('checks that both passwords are there, meet every rule and match', () => {
    expect(newPasswordProblems('', '')).toEqual({ password: 'required', confirm: 'required' })
    expect(newPasswordProblems('short', 'short')).toEqual({ password: 'rules' })
    expect(newPasswordProblems('long enough', 'long enough')).toEqual({ password: 'rules' })
    expect(newPasswordProblems(STRONG, 'different')).toEqual({ confirm: 'mismatch' })
    expect(newPasswordProblems(STRONG, STRONG)).toEqual({})
  })
})
