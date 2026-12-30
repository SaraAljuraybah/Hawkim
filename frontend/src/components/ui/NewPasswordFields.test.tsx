import { describe, expect, it } from 'vitest'
import { renderToStaticMarkup } from 'react-dom/server'
import { passwordRulesEn } from '../../content/profile.en'
import source from './NewPasswordFields.tsx?raw'
import { NewPasswordFields } from './NewPasswordFields'

const labels = { password: 'New Password', confirm: 'Confirm New Password', show: 'Show password', hide: 'Hide password' }
const render = (password: string, confirm: string, errors?: { password?: string; confirm?: string }) =>
  renderToStaticMarkup(<NewPasswordFields password={password} confirm={confirm} labels={labels} errors={errors}
    onPasswordChange={() => {}} onConfirmChange={() => {}} />)
/** Each checklist line: its state, icon, screen-reader word and text. */
const lines = (html: string) => [...html.matchAll(/<li[^>]*data-state="([^"]+)" class="([^"]*)"><svg[^>]*class="lucide lucide-([a-z-]+)[^"]*"[^>]*>.*?<\/svg><span><span class="sr-only">([^<]+): <\/span>([^<]+)<\/span><\/li>/g)]
  .map(([, state, classes, icon, word, text]) => ({ state, classes, icon, word, text }))

describe('NewPasswordFields', () => {
  it('lists the five rules under the new password and "Passwords match" under the confirmation', () => {
    const html = render('', '')
    expect(lines(html).map((line) => line.text)).toEqual([
      'At least 8 characters', 'At least one uppercase letter (A–Z)', 'At least one lowercase letter (a–z)', 'At least one number (0–9)',
      'At least one special character, such as ! @ # $ % &amp; *', 'Passwords match',
    ])
    const order = ['name="newPassword"', 'At least 8 characters', 'name="confirmPassword"', 'Passwords match'].map((text) => html.indexOf(text))
    expect(order).toEqual([...order].sort((a, b) => a - b))
  })

  it('keeps both passwords hidden by default, required, with the show/hide button and new-password autocomplete', () => {
    const html = render('', '')
    for (const name of ['newPassword', 'confirmPassword']) {
      const input = html.match(new RegExp(`<input[^>]*name="${name}"[^>]*>`))![0]
      expect(input).toContain('type="password"')
      expect(input).toContain('required=""')
      expect(input).toMatch(/autoComplete="new-password"/i)
    }
    expect(html.match(/aria-label="Show password"/g)).toHaveLength(2)
  })

  it('shows every line grey, "not met yet", with a circle, before anything is typed', () => {
    for (const line of lines(render('', ''))) {
      expect(line).toMatchObject({ state: 'notYet', icon: 'circle', word: 'Not met yet' })
      expect(line.classes).toContain('text-text-gray')
    }
  })

  it('shows met lines green with a check and the rest red with an x, as the person types', () => {
    const html = render('abc', 'abd')
    const byText = new Map(lines(html).map((line) => [line.text, line]))
    expect(byText.get('At least one lowercase letter (a–z)')).toMatchObject({ state: 'met', icon: 'check', word: 'Met' })
    expect(byText.get('At least one lowercase letter (a–z)')!.classes).toContain('text-status-approved-fg')
    for (const text of ['At least 8 characters', 'At least one uppercase letter (A–Z)', 'At least one number (0–9)', 'Passwords match']) {
      expect(byText.get(text), text).toMatchObject({ state: 'notMet', icon: 'x', word: 'Not met' })
      expect(byText.get(text)!.classes).toContain('text-status-rejected-fg')
    }
    expect(lines(render('Hawkim-2026', 'Hawkim-2026')).every((line) => line.state === 'met')).toBe(true)
  })

  it('links each field to its lines, names the list, and has one polite live region', () => {
    const html = render('', '')
    const rulesId = html.match(/<ul id="([^"]+)" aria-label="Password rules"/)![1]
    expect(html).toMatch(new RegExp(`<input[^>]*aria-describedby="${rulesId}"[^>]*name="newPassword"`))
    const matchId = html.match(/<li id="([^"]+)"[^>]*>.*?Passwords match/)![1]
    expect(html).toMatch(new RegExp(`<input[^>]*aria-describedby="${matchId}"[^>]*name="confirmPassword"`))
    expect(html.match(/aria-live="polite"/g)).toHaveLength(1)
    expect(html).toContain('<p aria-live="polite" class="sr-only"></p>')
    // The lines themselves are not live (they would be read on every keystroke).
    expect(html.match(/<ul[^>]*aria-live/)).toBeNull()
  })

  it('shows errors from Save under their field, keeping the checklist', () => {
    const html = render('abc', '', { password: 'Your password doesn’t meet all the rules below.', confirm: 'Enter your new password again.' })
    const input = html.match(/<input[^>]*name="newPassword"[^>]*>/)![0]
    expect(input).toContain('aria-invalid="true"')
    // Linked to both the error and the rules.
    expect(input.match(/aria-describedby="([^"]+)"/)![1].split(' ')).toHaveLength(2)
    expect(html).toContain('Your password doesn’t meet all the rules below.')
    expect(html).toContain('Enter your new password again.')
    expect(lines(html)).toHaveLength(6)
  })

  it('announces the changed lines once typing pauses, with the content file’s words', () => {
    expect(passwordRulesEn.announcement).toBe('{status}: {rule}.')
    expect(passwordRulesEn.status).toEqual({ met: 'Met', notMet: 'Not met', notYet: 'Not met yet' })
    expect(source).toContain('const ANNOUNCE_DELAY_MS = 1000')
    expect(source).toContain('changedChecklistItems(announced.current, now)')
  })

  it('uses design tokens only, no hard-coded colours', () => {
    expect(source).not.toMatch(/#[0-9a-f]{3,6}\b|text-(?:green|red|gray)-\d/i)
  })
})
