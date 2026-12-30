import { describe, expect, it, vi } from 'vitest'
import { renderToStaticMarkup } from 'react-dom/server'
import { MemoryRouter } from 'react-router-dom'
import { adminEn } from '../../content/admin.en'
import type { Department, Division } from '../../data/mock/types'
import { validateNewUser, type NewUser } from '../../lib/userAdmin'
import { UserForm } from './UserForm'
import formSource from './UserForm.tsx?raw'
import comboboxSource from '../ui/SelectCombobox.tsx?raw'

/*
 * Add / Edit Staff with a division that has no departments yet: it can be chosen (listed by name only), the
 * Department list says the division has none instead of listing options, and Save keeps its "required" error.
 */

const quality: Department = { id: 'qa', name: 'Quality Assurance', initials: 'QA', description: '', divisionId: 'quality', divisionName: 'Quality' }
const divisions: Division[] = [{ id: 'quality', name: 'Quality' }, { id: 'test', name: 'test' }]
vi.mock('../../state/departmentsContext', () => ({ useDepartments: () => ({ activeDivisions: divisions, activeDepartments: [quality] }) }))

const text = adminEn.addUser
const user = (divisionId: string): NewUser => ({ name: 'Sara', email: 'sara@test.invalid', phone: '+966512345678', position: 'Pharmacist', divisionId, departmentId: '', permissions: [] })
const render = (divisionId: string) => renderToStaticMarkup(
  <MemoryRouter><UserForm initial={user(divisionId)} otherUsers={[]} submitLabel="Add" onSubmit={() => {}} /></MemoryRouter>,
)
const control = (html: string, name: string) => html.match(new RegExp(`<input[^>]*name="${name}"[^>]*>`))![0]
/** The options of the listbox after the named input. */
const options = (html: string, name: string) => {
  const from = html.indexOf(`name="${name}"`)
  const list = html.slice(from).match(/<ul[^>]*role="listbox"[^>]*>(.*?)<\/ul>/)![1]
  return [...list.matchAll(/<li[^>]*role="option"[^>]*>(.*?)<\/li>/g)].map((match) => match[1].replace(/<[^>]+>/g, ''))
}

describe('Add / Edit Staff: a division with no departments yet', () => {
  it('can be chosen, listed by its name only', () => {
    expect(options(render(''), 'division')).toEqual(['Quality', 'test'])
    expect(render('')).not.toContain('No departments yet')
    expect(render('').match(/<li[^>]*role="option"[^>]*>/g)!.some((tag) => tag.includes('aria-disabled'))).toBe(false)
    expect(control(render('test'), 'division')).toContain('value="test"')
  })

  it('leaves the Department field with no options, and says why inside the list only (nothing under the field)', () => {
    const html = render('test')
    const department = control(html, 'department')
    expect(department).not.toContain('disabled=""')
    expect(options(html, 'department')).toEqual([])
    const message = text.department.divisionHasNone
    expect(message).toBe('This division has no departments yet.')
    // Not under the field: the closed form doesn't show it, and the field has no hint.
    expect(html).not.toContain(message)
    expect(html).not.toContain('Add a department to it first')
    expect(department).not.toMatch(/aria-describedby="[^"]*-hint/)
    // Inside the list, in place of options: the list's "no options" text, in its polite live region (read by
    // screen readers when the list opens, and linked to the field while shown).
    expect(formSource).toContain('noMatchesText={divisionHasNone ? content.department.divisionHasNone : content.department.noMatches}')
    expect(comboboxSource).toMatch(/<div aria-live="polite">\s*\{showNoMatches && \(\s*<p id=\{noMatchesId\}/)
    expect(comboboxSource).toContain('showNoMatches ? noMatchesId : undefined')
  })

  it('keeps the usual Department field for a division with departments', () => {
    const html = render('quality')
    expect(options(html, 'department')).toEqual(['Quality Assurance'])
    expect(html).not.toContain(text.department.divisionHasNone)
  })

  it('keeps the "required" error when saving without a department', () => {
    expect(validateNewUser(user('test'), [], [quality])).toMatchObject({ departmentId: 'department-required' })
    expect(text.errors.departmentRequired).toBeTruthy()
  })
})
