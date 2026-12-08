import { beforeEach, describe, expect, it, vi } from 'vitest'
import { isValidElement, type ReactElement, type ReactNode } from 'react'
import type { Sop } from '../../data/mock/types'
import { SopTitleTakenError } from '../../lib/sopTitle'
import { SopDetailsCard } from './SopDetailsCard'

/* Edit SOP Details: a title another SOP of the organization already has (sop_title_taken, 20261208140000). */

// Hooks as plain storage, so the card and its dialog can be called as functions and their handlers run without a browser.
const host = vi.hoisted(() => ({ states: [] as unknown[], index: 0, refs: [] as { current: unknown }[], refIndex: 0, save: vi.fn() }))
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

const sop: Sop = {
  id: 's', code: 'SOP-001', title: 'Signal Detection', departmentId: 'pv', authorId: 'a', coAuthorIds: [], status: 'draft',
  version: '1', lastUpdated: '2026-11-10', fileName: 'sop.pdf', fileType: 'pdf', description: '',
  reviewers: [], approvers: [], versions: [], comments: [], timeline: [], complianceChecks: [],
}
type Element = ReactElement<Record<string, unknown>>
function elements(node: ReactNode): Element[] {
  if (Array.isArray(node)) return node.flatMap(elements)
  if (!isValidElement<Record<string, unknown>>(node)) return []
  return [node, ...elements(node.props.children as ReactNode)]
}
/** The card, then its Edit dialog (a component of its own) when open, rendered as plain function calls. */
function render(): Element[] {
  host.index = 0; host.refIndex = 0
  const card = elements(SopDetailsCard({ sop, divisionName: 'Medical', departmentName: 'Pharmacovigilance', onSave: host.save }))
  const dialog = card.find((item) => typeof item.type === 'function' && item.type.name === 'SopDetailsDialog')
  return dialog ? [...card, ...elements((dialog.type as (props: unknown) => ReactNode)(dialog.props))] : card
}
const openEdit = () => (render().find((item) => item.props.size === 'sm' && typeof item.props.onClick === 'function')!.props.onClick as () => void)()
const titleField = () => render().find((item) => item.props.name === 'sopTitle')!
const setTitle = (value: string) => (titleField().props.onChange as (event: unknown) => void)({ target: { value } })
const confirm = () => (render().find((item) => typeof item.props.onConfirm === 'function')!.props.onConfirm as () => Promise<boolean | void>)()
const TAKEN = 'An SOP with this title already exists in your organization.'

beforeEach(() => {
  host.states = []; host.refs = []; host.index = 0; host.refIndex = 0
  vi.clearAllMocks()
  host.save.mockRejectedValue(new SopTitleTakenError())
})

describe('Edit SOP Details: a title already used in the organization', () => {
  it('shows the message under Title only, moves focus there and keeps the dialog open', async () => {
    openEdit()
    setTitle('Case Processing')
    render()
    // The refs in order: the card's Edit button, then the dialog's Title and Description.
    const [, titleFocus, descriptionFocus] = host.refs.map((ref) => { const spy = vi.fn(); ref.current = { focus: spy }; return spy })
    await expect(confirm()).resolves.toBe(false)
    expect(host.save).toHaveBeenCalledExactlyOnceWith({ title: 'Case Processing', description: '' })
    expect(titleField().props.error).toBe(TAKEN)
    expect(titleFocus).toHaveBeenCalledOnce()
    expect(descriptionFocus).not.toHaveBeenCalled()
    // No generic "couldn't be saved" message.
    expect(render().some((item) => typeof item.props.children === 'string' && item.props.children.includes("couldn't be saved"))).toBe(false)
  })

  it('refuses the same title again before saving, until the title changes', async () => {
    openEdit()
    setTitle('Case Processing')
    await confirm()
    host.save.mockClear()
    await expect(confirm()).resolves.toBe(false)
    expect(host.save).not.toHaveBeenCalled()
    setTitle('Case Processing v2')
    expect(titleField().props.error).toBeUndefined()
  })

  it('keeps any other failure as the dialog’s message, not under Title', async () => {
    host.save.mockRejectedValue(new Error('network'))
    openEdit()
    setTitle('Case Processing')
    await expect(confirm()).resolves.toBe(false)
    expect(titleField().props.error).toBeUndefined()
    expect(render().some((item) => typeof item.props.children === 'string' && item.props.children.includes("couldn't be saved"))).toBe(true)
  })
})
