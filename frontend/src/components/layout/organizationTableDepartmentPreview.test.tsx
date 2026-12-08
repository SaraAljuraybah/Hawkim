import { beforeEach, describe, expect, it, vi } from 'vitest'
import { isValidElement, type ReactElement, type ReactNode } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { organizationRows } from '../../lib/organization'
import type { OrganizationHierarchy } from '../../services/organization'
import { DepartmentPreview } from '../admin/DepartmentPreview'
import type { ManagedDepartment } from '../../services/organizationAdmin'
import { OrganizationTable } from './OrganizationTable'

/* Organizational Structure: a department's name opens its details, in the Divisions and Departments preview (DepartmentPreview). */

// The table's state, kept between calls, so a click can be followed by the next render.
const host = vi.hoisted(() => ({ states: [] as unknown[], index: 0, refs: [] as { current: unknown }[], refIndex: 0 }))
vi.mock('react', async (original) => ({ ...await original<typeof import('react')>(), useState: (initial: unknown) => {
  const index = host.index++
  if (!(index in host.states)) host.states[index] = typeof initial === 'function' ? (initial as () => unknown)() : initial
  return [host.states[index], (value: unknown) => {
    host.states[index] = typeof value === 'function' ? (value as (previous: unknown) => unknown)(host.states[index]) : value
  }]
}, useRef: (initial: unknown) => {
  const index = host.refIndex++
  if (!(index in host.refs)) host.refs[index] = { current: initial }
  return host.refs[index]
} }))
beforeEach(() => { host.states = []; host.index = 0; host.refs = []; host.refIndex = 0 })

const hierarchy: OrganizationHierarchy = {
  organization: null,
  divisions: [
    { id: 'ops', name: 'Operations', email: 'ops@test.invalid', description: 'Runs the sites.' },
    { id: 'rnd', name: 'R and D', email: null, description: null },
  ],
  departments: [
    { id: 'qa', name: 'Quality', divisionId: 'ops', email: 'quality@test.invalid', employees: [] },
    { id: 'legacy', name: 'Legacy', divisionId: 'ops', email: null, employees: [] },
  ],
}
const filters = { query: '', divisions: [], departments: [], roles: [] }

type Element = ReactElement<Record<string, unknown>>
function elements(node: ReactNode): Element[] {
  if (Array.isArray(node)) return node.flatMap(elements)
  if (!isValidElement<Record<string, unknown>>(node)) return []
  return [node, ...elements(node.props.children as ReactNode)]
}
function render() {
  host.index = 0
  host.refIndex = 0
  return elements(OrganizationTable({ rows: organizationRows(hierarchy, filters), filtering: false, filterKey: '[]',
    departmentDescription: (id) => id === 'qa' ? 'Keeps quality high.' : undefined }))
}
const button = (tree: Element[], label: string) => tree.find((item) => item.type === 'button' && item.props['aria-label'] === label)!
const preview = (tree: Element[]) => tree.find((item) => item.type === DepartmentPreview)
const open = (name: string, focus = vi.fn()) =>
  (button(render(), `View ${name} details`).props.onClick as (event: unknown) => void)({ currentTarget: { focus } })
// The same department as the Divisions and Departments page loads it (services/organizationAdmin).
const managed: ManagedDepartment = {
  id: 'qa', name: 'Quality', initials: 'QA', description: 'Keeps quality high.', division_id: 'ops', email: 'quality@test.invalid',
  updated_at: 'r1', people: [], employees: 0, sops: 0, status_counts: {},
}

describe('the department name on Organizational Structure', () => {
  it('opens the Divisions and Departments preview with its name, division, description and email, without expanding it', () => {
    expect(preview(render())).toBeUndefined()
    open('Quality')
    const tree = render()
    expect(preview(tree)?.props.department).toEqual({ name: 'Quality', description: 'Keeps quality high.', email: 'quality@test.invalid' })
    expect(preview(tree)?.props.divisionName).toBe('Operations')
    expect(button(tree, 'Show staff in Quality').props['aria-expanded']).toBe(false)
  })

  it('looks exactly like the preview on Divisions and Departments', () => {
    open('Quality')
    const { department, divisionName } = preview(render())!.props as { department: ManagedDepartment; divisionName: string }
    const here = renderToStaticMarkup(<DepartmentPreview department={department} divisionName={divisionName} onClose={vi.fn()} />)
    const manage = renderToStaticMarkup(<DepartmentPreview department={managed} divisionName="Operations" onClose={vi.fn()} />)
    expect(here).toBe(manage)
    expect(here).toMatch(/<h2[^>]*>Quality<\/h2>/)
    expect(here).toMatch(/>Close<\/button>/)
    for (const label of ['Edit', 'Delete', 'Save']) expect(here).not.toMatch(new RegExp(`>${label}[^<]*</button>`))
  })

  it('says what a department without a description or email doesn’t have, as on Divisions and Departments', () => {
    open('Legacy')
    const { department, divisionName } = preview(render())!.props as { department: ManagedDepartment; divisionName: string }
    const html = renderToStaticMarkup(<DepartmentPreview department={department} divisionName={divisionName} onClose={vi.fn()} />)
    expect(html).toContain('>Not provided.<')
    expect(html).toContain('>No email recorded.<')
  })

  it('closes from the dialog and gives focus back to the name', () => {
    const focus = vi.fn()
    open('Quality', focus)
    ;(preview(render())!.props.onClose as () => void)()
    expect(preview(render())).toBeUndefined()
    expect(focus).toHaveBeenCalledOnce()
  })
})
