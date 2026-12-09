import { describe, expect, it, vi } from 'vitest'
import { isValidElement, type ReactElement, type ReactNode } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { sopMatchesSearch } from '../../lib/sopSearch'
import { SearchField } from './SearchField'

/* The SOP search (My SOPs and the SOP Directory): a plain text field that filters as the user types. */

// useRef as plain storage, so the field can be called as a function and its clear button pressed without a browser.
vi.mock('react', async (original) => ({ ...await original<typeof import('react')>(), useRef: (initial: unknown) => ({ current: initial }) }))

type Element = ReactElement<Record<string, unknown>>
function elements(node: ReactNode): Element[] {
  if (Array.isArray(node)) return node.flatMap(elements)
  if (!isValidElement<Record<string, unknown>>(node)) return []
  return [node, ...Object.values(node.props).flatMap((value) => elements(value as ReactNode))]
}

describe('SearchField', () => {
  it('is a plain search input (no dropdown), with a search icon while empty', () => {
    const html = renderToStaticMarkup(<SearchField name="sopSearch" label="Search SOPs" value="" onChange={() => {}} clearLabel="Clear search" />)
    expect(html).toMatch(/<input[^>]*type="search"/)
    expect(html).not.toContain('role="combobox"')
    expect(html).not.toContain('Clear search')
  })

  it('has a clear (x) button while it has text: it empties the field and puts focus back in it', () => {
    const onChange = vi.fn()
    const focus = vi.fn()
    const inputRef = { current: { focus } as unknown as HTMLInputElement }
    const tree = elements(SearchField({ name: 'sopSearch', label: 'Search SOPs', value: 'signal', onChange, clearLabel: 'Clear search', inputRef }))
    const clear = tree.find((item) => item.type === 'button' && item.props['aria-label'] === 'Clear search')!
    expect(clear.props.type).toBe('button')
    ;(clear.props.onClick as () => void)()
    expect(onChange).toHaveBeenCalledExactlyOnceWith('')
    expect(focus).toHaveBeenCalledOnce()
  })

  it('reports each change as the user types', () => {
    const onChange = vi.fn()
    const tree = elements(SearchField({ name: 'sopSearch', label: 'Search SOPs', value: '', onChange, clearLabel: 'Clear search' }))
    const field = tree.find((item) => item.props.name === 'sopSearch')!
    ;(field.props.onChange as (event: unknown) => void)({ target: { value: 'sig' } })
    expect(onChange).toHaveBeenCalledWith('sig')
  })
})

describe('sopMatchesSearch', () => {
  const sop = { title: 'إجراء كشف  الإشارات', code: 'SOP-078' }
  it.each(['كشف', 'كشف الإشارات', '  إجراء   كشف ', 'sop-078', '078', ''])('finds %j (title or code, any case, runs of spaces as one)', (query) => {
    expect(sopMatchesSearch(sop, query)).toBe(true)
  })
  it('doesn’t find another text', () => {
    expect(sopMatchesSearch(sop, 'مراجعة')).toBe(false)
    expect(sopMatchesSearch({ title: 'Signal Detection', code: 'SOP-1' }, 'signal  detections')).toBe(false)
    expect(sopMatchesSearch({ title: 'Signal Detection', code: 'SOP-1' }, 'SIGNAL   detection')).toBe(true)
  })
})
