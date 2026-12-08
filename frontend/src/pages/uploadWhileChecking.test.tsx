import { beforeEach, describe, expect, it, vi } from 'vitest'
import { isValidElement, type ReactElement, type ReactNode } from 'react'
import { FileDialog } from '../components/workflow/FileDialog'
import { VersionHistory } from '../components/workflow/VersionHistory'
import { Button } from '../components/ui/Button'
import { FormDialog } from '../components/ui/FormDialog'
import { Tooltip } from '../components/ui/Tooltip'
import type { ComplianceCheck, Guideline, Sop, SopVersion, User } from '../data/mock/types'
import { ComplianceCheckRunningError } from '../lib/compliance'
import { SopDeleteError } from '../lib/mySops'
import { SopWorkflowPage } from './SopWorkflowPage'

/*
 * SOP workflow page: Add SOP (a new version) isn't available while a compliance check of the SOP is running, with
 * the reason in its tooltip; it comes back when the page reads the SOP again after the check ends. A refusal from
 * the database shows the same message, not the general one.
 */

const MESSAGE = 'A compliance check is running. You can upload a new version when it finishes.'

const fixture = vi.hoisted(() => ({
  slots: [] as { value: unknown }[], index: 0,
  user: null as unknown as User, sops: [] as Sop[], params: {} as Record<string, string>,
  deleteVersion: vi.fn(async (_id: string, _version: string) => {}),
}))
// Hooks as plain storage, so the page can be called as a function and its handlers run without a browser.
vi.mock('react', async (original) => {
  const react = await original<typeof import('react')>()
  const slot = (initial: () => unknown) => {
    const index = fixture.index++
    return fixture.slots[index] ?? (fixture.slots[index] = { value: initial() })
  }
  return { ...react,
    useState: (initial: unknown) => {
      const item = slot(() => typeof initial === 'function' ? (initial as () => unknown)() : initial)
      return [item.value, (next: unknown) => { item.value = typeof next === 'function' ? (next as (value: unknown) => unknown)(item.value) : next }]
    },
    useRef: (initial: unknown) => slot(() => ({ current: initial })).value,
  }
})
vi.mock('react-router-dom', async (original) => ({ ...await original<typeof import('react-router-dom')>(), useParams: () => fixture.params }))
vi.mock('../services/files', () => ({ downloadFileAs: vi.fn(), fileUrlOf: vi.fn(async () => '/preview.pdf'), signedFileUrl: vi.fn(), SIGNED_URL_SECONDS: 600 }))
vi.mock('../hooks/useFileUrl', async (original) => ({ ...await original<typeof import('../hooks/useFileUrl')>(), useFileUrl: () => '/signed/current' }))
vi.mock('../hooks/useDocumentTitle', () => ({ useDocumentTitle: () => {} }))
vi.mock('../state/sessionContext', () => ({ useCurrentUser: () => fixture.user, useSession: () => ({ status: 'signed-in', user: fixture.user }) }))
vi.mock('../state/sopsContext', () => ({ useSops: () => ({ sops: fixture.sops, deleteVersion: fixture.deleteVersion }) }))
vi.mock('../state/usersContext', () => ({ useUsers: () => ({ users: [fixture.user], activeUsers: [fixture.user], nameOf: (id?: string) => id ?? '', getUser: () => fixture.user }) }))
vi.mock('../state/departmentsContext', () => ({ useDepartments: () => ({ departments: [{ id: 'home', name: 'Home', initials: 'HM', description: '', requiresComplianceCheck: true }], nameOf: () => 'Home', getDepartment: () => undefined }) }))
vi.mock('../state/guidelinesContext', () => ({ useGuidelines: () => ({ current: { version: '4.0' } }) }))

const person = (id: string): User => ({ id, name: id, email: `${id}@test.invalid`, initials: 'XX', departmentId: 'home', permissions: ['author'] })
const version = (number: string): SopVersion => ({
  version: number, fileName: `v${number}.pdf`, fileType: 'pdf', storagePath: `org/author/${number}.pdf`, uploadedAt: '2026-12-01T08:00:00Z', uploadedById: 'author',
})
const check = (status: ComplianceCheck['status']): ComplianceCheck => ({
  id: 'c1', sopId: 'sop-1', version: '2', status, startedAt: new Date(Date.now() - 60_000).toISOString(), engine: 'hawkim',
  guideline: { version: '4.0' } as Guideline, findings: [],
})
function sop(checks: ComplianceCheck[]): Sop {
  return {
    id: 'sop-1', code: 'SOP-001', title: 'Signal Detection', description: '', departmentId: 'home', authorId: 'author', coAuthorIds: ['coauthor'],
    status: 'draft', version: '2', lastUpdated: '2026-12-01', fileName: 'v2.pdf', fileType: 'pdf',
    versions: [version('1'), version('2')], reviewers: [], approvers: [], comments: [], timeline: [], complianceChecks: checks,
  }
}

type Element = ReactElement<Record<string, unknown>>
/** Every element, also those given in props other than children (a Section's actions). */
function elements(node: ReactNode): Element[] {
  if (Array.isArray(node)) return node.flatMap(elements)
  if (!isValidElement<Record<string, unknown>>(node)) return []
  return [node, ...Object.values(node.props).flatMap((value) => elements(value as ReactNode))]
}
const textOf = (node: ReactNode): string => Array.isArray(node) ? node.map(textOf).join('') : typeof node === 'string' ? node
  : isValidElement<{ children?: ReactNode }>(node) ? textOf(node.props.children) : ''
function render(): Element[] {
  fixture.index = 0
  return elements(SopWorkflowPage())
}
/** Add SOP in SOP History: the button, and the tooltip around it if any. */
function addSop(tree: Element[]) {
  const tooltip = tree.find((item) => item.type === Tooltip && elements((item.props.children as (id: string) => ReactNode)('tip'))
    .some((inner) => inner.type === Button && textOf(inner.props.children as ReactNode).includes('Add SOP')))
  const inside = tooltip ? elements((tooltip.props.children as (id: string) => ReactNode)('tip')) : tree
  const button = inside.find((item) => item.type === Button && textOf(item.props.children as ReactNode).includes('Add SOP'))!
  return { tooltip, button }
}

beforeEach(() => {
  fixture.slots = []; fixture.index = 0; fixture.params = { id: 'sop-1' }
  fixture.deleteVersion.mockReset()
})

describe('Add SOP (a new version) while a compliance check is running', () => {
  it.each([['the main author', 'author'], ['a co-author', 'coauthor']])('%s: disabled, with the reason in its tooltip', (_, id) => {
    fixture.user = person(id); fixture.sops = [sop([check('running')])]
    const { tooltip, button } = addSop(render())
    expect(tooltip?.props.text).toBe(MESSAGE)
    expect(button.props['aria-disabled']).toBe(true)
    expect(button.props['aria-describedby']).toBe('tip')
    expect(button.props.onClick).toBeUndefined()
  })

  it('comes back when the page reads the SOP again after the check ends (no reload)', () => {
    fixture.user = person('author'); fixture.sops = [sop([check('running')])]
    expect(addSop(render()).tooltip).toBeDefined()
    fixture.sops = [sop([check('completed')])]
    const { tooltip, button } = addSop(render())
    expect(tooltip).toBeUndefined()
    expect(button.props['aria-disabled']).toBeUndefined()
    expect(typeof button.props.onClick).toBe('function')
  })

  it('a refusal from the database (a check started meanwhile) shows the same message', () => {
    fixture.user = person('author'); fixture.sops = [sop([])]
    ;(addSop(render()).button.props.onClick as (event: { currentTarget: HTMLElement }) => void)({ currentTarget: {} as HTMLElement })
    const dialog = render().find((item) => item.type === FileDialog)!
    const failureMessage = dialog.props.failureMessage as (error: unknown) => string | undefined
    expect(failureMessage(new ComplianceCheckRunningError())).toBe(MESSAGE)
    // Anything else keeps the dialog's general message.
    expect(failureMessage(new Error('Failed to fetch'))).toBeUndefined()
  })
})

describe('Delete the version being checked', () => {
  it('is blocked, with its reason; another version isn’t', () => {
    fixture.user = person('author'); fixture.sops = [sop([check('running')])]
    const history = render().find((item) => item.type === VersionHistory)!
    const reason = history.props.deleteReason as (version: SopVersion) => string | undefined
    expect(reason(version('2'))).toBe('A compliance check is running on this version. You can delete it when it finishes.')
    expect(reason(version('1'))).toBeUndefined()
  })

  it.each([
    ['the Edge Function’s check-running', new SopDeleteError('check-running', 'compliance_check_running')],
    ['the browser’s own rule', new ComplianceCheckRunningError()],
  ])('a refusal (%s) says why, not the general message', async (_, refusal) => {
    fixture.user = person('author'); fixture.sops = [sop([])]
    fixture.deleteVersion.mockRejectedValue(refusal)
    const history = render().find((item) => item.type === VersionHistory)!
    ;(history.props.onDelete as (version: SopVersion, trigger: HTMLElement) => void)(version('2'), {} as HTMLElement)
    const dialog = () => render().find((item) => item.type === FormDialog && item.props.open === true && String(item.props.title).includes('v2'))!
    expect(await (dialog().props.onConfirm as () => Promise<unknown>)()).toBe(false)
    const alert = elements(dialog().props.children as ReactNode).find((item) => item.props.role === 'alert')
    expect(textOf(alert?.props.children as ReactNode)).toBe('A compliance check is running on this version. You can delete it when it finishes.')
  })
})
