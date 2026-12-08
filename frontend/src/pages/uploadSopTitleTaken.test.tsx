import { beforeEach, describe, expect, it, vi } from 'vitest'
import { isValidElement, type ReactElement, type ReactNode } from 'react'
import type { Department, User } from '../data/mock/types'
import { SopTitleTakenError } from '../lib/sopTitle'
import { UploadSopPage } from './UploadSopPage'

/* Add SOP: a title another SOP of the organization already has (sop_title_taken, 20261208140000). */

// Hooks as plain storage, so the page can be called as a function and its submit handler run without a browser
// (as in pages/admin/departmentFormPageDuplicateName.test.tsx).
const host = vi.hoisted(() => ({
  states: [] as unknown[], index: 0, refs: [] as { current: unknown }[], refIndex: 0, addDraft: vi.fn(), navigate: vi.fn(),
}))
vi.mock('react', async (original) => ({
  ...await original<typeof import('react')>(),
  useState: (initial: unknown) => {
    const index = host.index++
    if (!(index in host.states)) host.states[index] = typeof initial === 'function' ? (initial as () => unknown)() : initial
    return [host.states[index], (value: unknown) => {
      host.states[index] = typeof value === 'function' ? (value as (previous: unknown) => unknown)(host.states[index]) : value
    }]
  },
  useRef: (initial: unknown) => {
    const index = host.refIndex++
    if (!(index in host.refs)) host.refs[index] = { current: initial }
    return host.refs[index]
  },
}))
vi.mock('react-router-dom', async (original) => ({ ...await original<typeof import('react-router-dom')>(), useNavigate: () => host.navigate }))
const home: Department = { id: 'pv', name: 'Pharmacovigilance', initials: 'PV', description: '', divisionId: 'medical', divisionName: 'Medical Affairs' }
const author: User = { id: 'author', name: 'Author', email: 'author@example.test', initials: 'AU', permissions: ['author'], departmentId: 'pv' }
vi.mock('../hooks/useDocumentTitle', () => ({ useDocumentTitle: () => {} }))
vi.mock('../state/sessionContext', () => ({ useCurrentUser: () => author }))
vi.mock('../state/sopsContext', () => ({ useSops: () => ({ addDraft: host.addDraft }) }))
vi.mock('../state/activeDepartmentContext', () => ({ useActiveDepartment: () => ({ activeDepartment: home, homeDepartment: home }) }))

type Element = ReactElement<Record<string, unknown>>
function elements(node: ReactNode): Element[] {
  if (Array.isArray(node)) return node.flatMap(elements)
  if (!isValidElement<Record<string, unknown>>(node)) return []
  return [node, ...elements(node.props.children as ReactNode)]
}
function render(): Element[] {
  host.index = 0; host.refIndex = 0
  return elements(UploadSopPage())
}
const titleField = () => render().find((item) => item.props.name === 'title')!
const setTitle = (value: string) => (titleField().props.onChange as (event: unknown) => void)({ target: { value } })
const setFile = () => (render().find((item) => Array.isArray(item.props.extensions))!.props.onChange as (files: File[]) => void)([new File(['x'], 'sop.pdf')])
const submit = () => (render().find((item) => item.type === 'form')!.props.onSubmit as (event: unknown) => Promise<void>)({ preventDefault: () => {} })
const TAKEN = 'An SOP with this title already exists in your organization.'

beforeEach(() => {
  host.states = []; host.refs = []; host.index = 0; host.refIndex = 0
  vi.clearAllMocks()
  host.addDraft.mockRejectedValue(new SopTitleTakenError())
})

describe('Add SOP: a title already used in the organization', () => {
  it('shows the message under Title only, moves focus there and stays on the page', async () => {
    setTitle('Signal Detection')
    setFile()
    render()
    // The refs in the page's order: Title, then the file's Browse button.
    const [titleFocus, browseFocus] = host.refs.map((ref) => { const spy = vi.fn(); ref.current = { focus: spy }; return spy })
    await submit()
    expect(host.addDraft).toHaveBeenCalledOnce()
    expect(titleField().props.error).toBe(TAKEN)
    expect(titleFocus).toHaveBeenCalledOnce()
    expect(browseFocus).not.toHaveBeenCalled()
    // No form-level message (no generic error), and no navigation away.
    expect(render().some((item) => item.props.role === 'alert')).toBe(false)
    expect(host.navigate).not.toHaveBeenCalled()
  })

  it('refuses the same title again (ignoring case and spaces) before saving, until the title changes', async () => {
    setTitle('Signal Detection')
    setFile()
    await submit()
    host.addDraft.mockClear()
    setTitle('  signal   DETECTION ')
    await submit()
    expect(host.addDraft).not.toHaveBeenCalled()
    expect(titleField().props.error).toBe(TAKEN)
    setTitle('Signal Detection 2')
    ;(titleField().props.onBlur as () => void)()
    expect(titleField().props.error).toBeUndefined()
    host.addDraft.mockResolvedValue({})
    await submit()
    expect(host.addDraft).toHaveBeenCalledOnce()
  })

  it('keeps any other failure as the form message, not under Title', async () => {
    host.addDraft.mockRejectedValue(new Error('network'))
    setTitle('Signal Detection')
    setFile()
    await submit()
    expect(titleField().props.error).toBeUndefined()
    expect(render().some((item) => item.props.role === 'alert')).toBe(true)
  })
})
