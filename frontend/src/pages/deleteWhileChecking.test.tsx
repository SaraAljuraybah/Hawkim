import { beforeEach, describe, expect, it, vi } from 'vitest'
import { isValidElement, type ReactElement, type ReactNode } from 'react'
import { DeleteSopDialog } from '../components/mySops/DeleteSopDialog'
import { FormDialog } from '../components/ui/FormDialog'
import { TextAreaField } from '../components/ui/TextAreaField'
import { VersionHistory } from '../components/workflow/VersionHistory'
import { mySopsEn } from '../content/mySops.en'
import type { ComplianceCheck, Guideline, Sop, SopVersion, User } from '../data/mock/types'
import type { SopStatus } from '../types/status'
import { SopWorkflowPage } from './SopWorkflowPage'

/*
 * SOP workflow page, Version History (20261209120000):
 *   A. the version a compliance check is running on can be deleted, after a confirmation that says the check stops;
 *   B. the last version deletes the whole SOP, with the dialog, justification and rules of My SOPs, then goes to
 *      My SOPs, which announces it;
 *   C. the delete dialog of My SOPs warns when a check of the SOP is running.
 */

const fixture = vi.hoisted(() => ({
  slots: [] as { value: unknown }[], index: 0,
  user: null as unknown as User, sops: [] as Sop[], params: {} as Record<string, string>,
  deleteVersion: vi.fn(async (_id: string, _version: string) => {}),
  deleteSop: vi.fn(async (_id: string, _reason: string) => {}),
  navigate: vi.fn(),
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
vi.mock('react-router-dom', async (original) => ({
  ...await original<typeof import('react-router-dom')>(), useParams: () => fixture.params, useNavigate: () => fixture.navigate,
}))
vi.mock('../services/files', () => ({ downloadFileAs: vi.fn(), fileUrlOf: vi.fn(async () => '/preview.pdf'), signedFileUrl: vi.fn(), SIGNED_URL_SECONDS: 600 }))
vi.mock('../hooks/useFileUrl', async (original) => ({ ...await original<typeof import('../hooks/useFileUrl')>(), useFileUrl: () => '/signed/current' }))
vi.mock('../hooks/useDocumentTitle', () => ({ useDocumentTitle: () => {} }))
vi.mock('../state/sessionContext', () => ({ useCurrentUser: () => fixture.user, useSession: () => ({ status: 'signed-in', user: fixture.user }) }))
vi.mock('../state/sopsContext', () => ({ useSops: () => ({ sops: fixture.sops, deleteVersion: fixture.deleteVersion, deleteSop: fixture.deleteSop }) }))
vi.mock('../state/usersContext', () => ({ useUsers: () => ({ users: [fixture.user], activeUsers: [fixture.user], nameOf: (id?: string) => id ?? '', getUser: () => fixture.user }) }))
vi.mock('../state/departmentsContext', () => ({ useDepartments: () => ({ departments: [{ id: 'home', name: 'Home', initials: 'HM', description: '', requiresComplianceCheck: true }], nameOf: () => 'Home', getDepartment: () => undefined }) }))
vi.mock('../state/guidelinesContext', () => ({ useGuidelines: () => ({ current: { version: '4.0' } }) }))

const CHECK_VERSION = 'A compliance check is running on this version. Deleting it will stop the check.'
const CHECK_SOP = 'A compliance check is running on this SOP. Deleting it will stop the check.'
const LAST = 'This is the last version. Deleting it will delete the whole SOP.'
const IN_REVIEW = 'Deleting it withdraws every pending and accepted review request, and the reviewers will see your justification.'
const DELETED = 'The SOP is permanently deleted with all its versions and files, reviews, comments and history.'
const PERMANENT = "This can't be undone."
const REMOVED_V2 = 'v2 will be removed from the SOP history, and its compliance reports will no longer be listed. v1 becomes the current version.'

const person = (id: string): User => ({ id, name: id, email: `${id}@test.invalid`, initials: 'XX', departmentId: 'home', permissions: ['author'] })
const version = (number: string, uploadedById = 'author'): SopVersion => ({
  version: number, fileName: `v${number}.pdf`, fileType: 'pdf', storagePath: `org/author/${number}.pdf`, uploadedAt: '2026-12-01T08:00:00Z', uploadedById,
})
const check = (number: string): ComplianceCheck => ({
  id: 'c1', sopId: 'sop-1', version: number, status: 'running', startedAt: new Date(Date.now() - 60_000).toISOString(), engine: 'hawkim',
  guideline: { version: '4.0' } as Guideline, findings: [],
})
function sop(versions: SopVersion[], checks: ComplianceCheck[] = [], status: SopStatus = 'draft'): Sop {
  const current = versions[versions.length - 1]
  return {
    id: 'sop-1', code: 'SOP-001', title: 'Signal Detection', description: '', departmentId: 'home', authorId: 'author', coAuthorIds: ['coauthor', 'other'],
    status, version: current.version, lastUpdated: '2026-12-01', fileName: current.fileName, fileType: 'pdf',
    versions, reviewers: [], approvers: [], comments: [], timeline: [], complianceChecks: checks,
  }
}

type Element = ReactElement<Record<string, unknown>>
/** Every element, also those given in props other than children. */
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
function askToDelete(number: string) {
  const history = render().find((item) => item.type === VersionHistory)!
  ;(history.props.onDelete as (version: SopVersion, trigger: HTMLElement) => void)(version(number), {} as HTMLElement)
}
const versionDialog = () => render().find((item) => item.type === FormDialog && String(item.props.title).startsWith('Delete v'))!
const sopDialog = () => render().find((item) => item.type === DeleteSopDialog)


beforeEach(() => {
  fixture.slots = []; fixture.index = 0; fixture.params = { id: 'sop-1' }
  fixture.deleteVersion.mockReset(); fixture.deleteSop.mockReset(); fixture.navigate.mockReset()
  fixture.user = person('author')
})

describe('A. Deleting the version a compliance check is running on', () => {
  it('is available; the check reason is the first bullet, then what is removed (Cancel / a red Delete)', async () => {
    fixture.sops = [sop([version('1'), version('2')], [check('2')])]
    const reason = render().find((item) => item.type === VersionHistory)!.props.deleteReason as (version: SopVersion) => string | undefined
    expect(reason(version('2'))).toBeUndefined()
    askToDelete('2')
    const dialog = versionDialog()
    expect(dialog.props.open).toBe(true)
    expect(dialog.props.descriptionItems).toEqual([CHECK_VERSION, REMOVED_V2, PERMANENT])
    expect(dialog.props.description).toBeUndefined()
    expect(dialog.props).toMatchObject({ confirmLabel: 'Delete', cancelLabel: 'Cancel', confirmVariant: 'danger', wrapTitle: true })
    expect(sopDialog()).toBeUndefined()
    // The store is called (the database stops the check); a failure keeps the dialog open with the general message.
    fixture.deleteVersion.mockRejectedValue(new Error('Failed to fetch'))
    expect(await (dialog.props.onConfirm as () => Promise<unknown>)()).toBe(false)
    expect(fixture.deleteVersion).toHaveBeenCalledWith('sop-1', '2')
    const alert = elements(versionDialog().props.children as ReactNode).find((item) => item.props.role === 'alert')
    expect(textOf(alert?.props.children as ReactNode)).toBe('v2 could not be deleted.')
  })

  it('another version, or none being checked: what is removed and that it can’t be undone, and the same red Delete', () => {
    fixture.sops = [sop([version('1'), version('2')], [check('2')])]
    askToDelete('1')
    expect(versionDialog().props.descriptionItems).toEqual(['v1 will be removed from the SOP history, and its compliance reports will no longer be listed.', PERMANENT])
    expect(versionDialog().props).toMatchObject({ confirmLabel: 'Delete', confirmVariant: 'danger' })
    fixture.slots = []; fixture.sops = [sop([version('1'), version('2')])]
    askToDelete('2')
    expect(versionDialog().props.descriptionItems).toEqual([REMOVED_V2, PERMANENT])
  })
})

describe('B. Deleting the last version deletes the SOP', () => {
  it('opens the My SOPs dialog (justification), deletes the SOP through deleteSop and goes to My SOPs', async () => {
    fixture.sops = [sop([version('1')])]
    askToDelete('1')
    const dialog = sopDialog()!
    expect(versionDialog().props.open).toBe(false)
    expect(dialog.props).toMatchObject({ title: 'Signal Detection', lastVersion: '1', inReview: false, checkRunning: false, content: mySopsEn.deleteSop })
    await (dialog.props.onConfirm as (reason: string) => Promise<void>)('No longer needed')
    expect(fixture.deleteSop).toHaveBeenCalledWith('sop-1', 'No longer needed')
    expect(fixture.deleteVersion).not.toHaveBeenCalled()
    expect(fixture.navigate).toHaveBeenCalledWith('/my-sops', { state: { deletedTitle: 'Signal Detection' } })
  })

  it('warns when a check is running, and says the reviews are withdrawn when in review', () => {
    fixture.sops = [sop([version('1')], [check('1')], 'in-review')]
    askToDelete('1')
    expect(sopDialog()!.props).toMatchObject({ checkRunning: true, inReview: true })
  })

  it('a refusal stays in the dialog (it throws), and the page doesn’t leave', async () => {
    fixture.sops = [sop([version('1')])]
    fixture.deleteSop.mockRejectedValue(new Error('refused'))
    askToDelete('1')
    await expect((sopDialog()!.props.onConfirm as (reason: string) => Promise<void>)('Reason')).rejects.toThrow('refused')
    expect(fixture.navigate).not.toHaveBeenCalled()
  })

  it('a co-author only if they added it', () => {
    fixture.user = person('coauthor')
    fixture.sops = [sop([version('1', 'coauthor')])]
    const reason = () => render().find((item) => item.type === VersionHistory)!.props.deleteReason as (version: SopVersion) => string | undefined
    expect(reason()(version('1', 'coauthor'))).toBeUndefined()
    fixture.user = person('other'); fixture.slots = []
    expect(reason()(version('1', 'coauthor'))).toBe('Restricted to author (main author) or the person who added this version')
  })
})

describe('C. The delete dialog (My SOPs, and the last version)', () => {
  const dialog = (props: Partial<Parameters<typeof DeleteSopDialog>[0]> = {}) => {
    fixture.index = 0
    return DeleteSopDialog({ title: 'Signal Detection', content: mySopsEn.deleteSop, onConfirm: async () => {}, onClose: () => {}, ...props }) as Element
  }

  it.each([
    ['My SOPs', {}, [DELETED, PERMANENT]],
    ['My SOPs, check running', { checkRunning: true }, [CHECK_SOP, DELETED, PERMANENT]],
    ['My SOPs, in review', { inReview: true }, [IN_REVIEW, DELETED, PERMANENT]],
    ['My SOPs, in review, check running', { inReview: true, checkRunning: true }, [CHECK_SOP, IN_REVIEW, DELETED, PERMANENT]],
    ['last version (draft)', { lastVersion: '1' }, [LAST, DELETED, PERMANENT]],
    ['last version, check running', { lastVersion: '1', checkRunning: true }, [CHECK_VERSION, LAST, DELETED, PERMANENT]],
    ['last version, in review', { lastVersion: '1', inReview: true }, [LAST, IN_REVIEW, DELETED, PERMANENT]],
    ['last version, in review, check running', { lastVersion: '1', inReview: true, checkRunning: true }, [CHECK_VERSION, LAST, IN_REVIEW, DELETED, PERMANENT]],
  ] as const)('%s: one bullet per reason, in order', (_, props, bullets) => {
    const shown = dialog(props)
    expect(shown.props.descriptionItems).toEqual(bullets)
    expect(shown.props.description).toBeUndefined()
    expect(shown.props).toMatchObject({ confirmVariant: 'danger', confirmLabel: 'Delete', wrapTitle: true })
  })

  it('the justification field is the same with or without a running check', () => {
    const plain = dialog()
    const checking = dialog({ checkRunning: true })
    expect(checking.props.title).toBe('Delete Signal Detection')
    const field = (tree: Element) => {
      const { onChange, ...props } = elements(tree.props.children as ReactNode).find((item) => item.type === TextAreaField)!.props
      expect(typeof onChange).toBe('function')
      return props
    }
    expect(field(checking)).toEqual(field(plain))
  })

  it('for the last version: the title names the version', () => {
    expect(dialog({ lastVersion: '3' }).props.title).toBe('Delete v3?')
  })
})
