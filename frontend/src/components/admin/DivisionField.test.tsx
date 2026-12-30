import { describe, expect, it } from 'vitest'
import { renderToStaticMarkup } from 'react-dom/server'
import { adminEn } from '../../content/admin.en'
import type { Department, Division } from '../../data/mock/types'
import { DivisionField } from './DivisionField'

const content = adminEn.addUser.division
const plain: Department = { id: 'plain', name: 'Plain', initials: 'PL', description: '' }
const medical: Department = { ...plain, id: 'grouped', divisionId: 'Medical Division' }
const MEDICAL: Division = { id: 'Medical Division', name: 'Medical Division' }
const render = (departments: Department[], value = '', error?: string, divisions: Division[] = [MEDICAL]) =>
  renderToStaticMarkup(<DivisionField divisions={divisions} departments={departments} content={content} value={value} error={error} onChange={() => {}} />)
/** Each option's markup, to read its state. */
const optionTags = (html: string) => [...html.matchAll(/<li[^>]*role="option"[^>]*>.*?<\/li>/g)].map((match) => match[0])
const input = (html: string) => html.match(/<input[^>]*>/)![0]
const options = (html: string) => [...html.matchAll(/<li[^>]*role="option"[^>]*>(.*?)<\/li>/g)].map((match) => match[1].replace(/<[^>]+>/g, ''))

describe('the Division field', () => {
  it('is a required, searchable combobox', () => {
    const html = render([medical, plain])
    expect(input(html)).toContain('role="combobox"')
    expect(input(html)).toContain('aria-autocomplete="list"')
    expect(input(html)).toContain('required=""')
    expect(input(html)).not.toContain('disabled=""')
    expect(html).toContain('role="listbox"')
    expect(html).toContain('>*<')
  })

  it('lists each division once, and no "No Division" choice', () => {
    expect(options(render([plain, medical, { ...medical, id: 'other' }]))).toEqual(['Medical Division'])
    expect(options(render([medical]))).toEqual(['Medical Division'])
  })

  it('shows the chosen division by name', () => {
    expect(input(render([medical, plain], 'Medical Division'))).toContain('value="Medical Division"')
  })

  it('shows its error, linked to the field', () => {
    const html = render([medical], '', 'Select a division from the list.')
    expect(html).toContain('Select a division from the list.')
    expect(input(html)).toContain('aria-invalid="true"')
    const errorId = html.match(/<p id="([^"]+)"[^>]*>.*?Select a division from the list\./)![1]
    expect(input(html)).toContain(`aria-describedby="${errorId}"`)
  })

  it('lists every active division by name only, those with no departments yet included and choosable', () => {
    const divisions = [{ id: 'test', name: 'test' }, MEDICAL, { id: 'b', name: 'Biologics' }]
    const html = render([medical], '', undefined, divisions)
    expect(options(html)).toEqual(['Biologics', 'Medical Division', 'test'])
    expect(html).not.toContain('No departments yet')
    for (const tag of optionTags(html)) {
      expect(tag).not.toContain('aria-disabled')
      expect(tag).toContain('cursor-pointer')
    }
    expect(input(render([medical], 'test', undefined, divisions))).toContain('value="test"')
  })

  it('still lists a division whose departments were all removed', () => {
    const html = render([{ ...medical, removedAt: '2026-12-01T00:00:00Z' }], '', undefined, [MEDICAL])
    expect(options(html)).toEqual(['Medical Division'])
  })

  it('still offers a department’s division the divisions list is missing', () => {
    const html = render([{ ...medical, divisionName: 'Medical' }], '', undefined, [])
    expect(options(html)).toEqual(['Medical'])
  })
})
