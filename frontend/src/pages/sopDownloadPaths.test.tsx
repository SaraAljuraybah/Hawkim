import { beforeEach, describe, expect, it, vi } from 'vitest'
import { isValidElement, type ReactElement, type ReactNode } from 'react'
import { PdfViewer } from '../components/sops/PdfViewer'
import { PreviewDialog } from '../components/workflow/PreviewDialog'
import { VersionHistory } from '../components/workflow/VersionHistory'
import { Button } from '../components/ui/Button'
import { IconButton } from '../components/ui/IconButton'
import type { Sop, SopVersion, User } from '../data/mock/types'
import { visibleSops } from '../state/visibleSops'
import { ReviewPage } from './ReviewPage'
import { SopDetailPage } from './SopDetailPage'
import { SopWorkflowPage } from './SopWorkflowPage'

/*
 * Every way to save an SOP file saves it as "<SOP title>_v<version of that file>.<ext>" (downloadFileAs), never under
 * the storage object's name: SOP page (directory and admin), Review page (reviewer, approver, a historical review),
 * Version History and its preview (author and co-authors). The title is Arabic with spaces: the name keeps them as
 * they are (no %20 or other encoding).
 */

const fixture = vi.hoisted(() => ({
  slots: [] as { value: unknown }[], index: 0,
  user: null as unknown as User, sops: [] as Sop[], params: {} as Record<string, string>,
  downloadFileAs: vi.fn(async (_file: unknown, _name: string) => {}),
  fileUrlOf: vi.fn(async (_file: unknown, _name?: string) => '/preview.pdf' as string | undefined),
}))
// Hooks as plain storage, so each page can be called as a function and its handlers run without a browser.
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
vi.mock('react-router-dom', async (original) => ({ ...await original<typeof import('react-router-dom')>(), useParams: () => fixture.params, useNavigate: () => vi.fn() }))
vi.mock('../services/files', () => ({ downloadFileAs: fixture.downloadFileAs, fileUrlOf: fixture.fileUrlOf, signedFileUrl: vi.fn(), SIGNED_URL_SECONDS: 600 }))
vi.mock('../hooks/useFileUrl', async (original) => ({ ...await original<typeof import('../hooks/useFileUrl')>(), useFileUrl: () => '/signed/current' }))
vi.mock('../hooks/useDocumentTitle', () => ({ useDocumentTitle: () => {} }))
vi.mock('../state/sessionContext', () => ({ useCurrentUser: () => fixture.user, useSession: () => ({ status: 'signed-in', user: fixture.user }) }))
vi.mock('../state/sopsContext', () => ({ useSops: () => ({ sops: fixture.sops }) }))
vi.mock('../state/usersContext', () => ({ useUsers: () => ({ users: [fixture.user], activeUsers: [fixture.user], nameOf: (id?: string) => id ?? '', getUser: () => fixture.user }) }))
vi.mock('../state/departmentsContext', () => ({ useDepartments: () => ({ departments: [{ id: 'home', name: 'Home', initials: 'HM', description: '', requiresComplianceCheck: false }], nameOf: () => 'Home', getDepartment: () => undefined }) }))
vi.mock('../state/guidelinesContext', () => ({ useGuidelines: () => ({ current: { version: '4.0' } }) }))

/** Arabic, with spaces (and a "/" that can't be in a file name). */
const TITLE = 'إجراء كشف / الإشارات'
const NAME = (version: string, ext = 'pdf') => `إجراء كشف الإشارات_v${version}.${ext}`

const person = (id: string, permissions: User['permissions']): User => ({ id, name: id, email: `${id}@test.invalid`, initials: 'XX', departmentId: 'home', permissions })
const version = (number: string, fileType: SopVersion['fileType'] = 'pdf'): SopVersion => ({
  // The stored object's name: what a download must never be saved as.
  version: number, fileName: `upload-${number}.${fileType}`, fileType, storagePath: `org/author/0c8f1e2a-${number}.${fileType}`,
  uploadedAt: `2026-10-0${number}T08:00:00Z`, uploadedById: 'author',
})
function sop(overrides: Partial<Sop> = {}): Sop {
  return {
    id: 'sop-1', code: 'SOP-001', title: TITLE, description: '', departmentId: 'home', authorId: 'author', coAuthorIds: ['coauthor'],
    status: 'published', version: '3', lastUpdated: '2026-11-01', fileName: 'upload-3.pdf', fileType: 'pdf',
    versions: [version('1'), version('2', 'docx'), version('3')],
    reviewers: [], approvers: [], comments: [], timeline: [], complianceChecks: [], ...overrides,
  }
}

type Element = ReactElement<Record<string, unknown>>
function elements(node: ReactNode): Element[] {
  if (Array.isArray(node)) return node.flatMap(elements)
  if (!isValidElement<Record<string, unknown>>(node)) return []
  return [node, ...elements(node.props.children as ReactNode)]
}
/** Calls a component element as a function (the harness's hooks keep their state). */
const expand = (element: Element) => elements((element.type as (props: unknown) => ReactNode)(element.props))
const textOf = (node: ReactNode): string => Array.isArray(node) ? node.map(textOf).join('') : typeof node === 'string' ? node
  : isValidElement<{ children?: ReactNode }>(node) ? textOf(node.props.children) : ''
const buttonLabelled = (tree: Element[], label: string) => tree.find((item) => item.type === Button && textOf(item.props.children as ReactNode).includes(label))
/** The last save: the file it read and the name it saved under. */
const saved = () => {
  const [file, name] = fixture.downloadFileAs.mock.lastCall!
  return { path: (file as SopVersion).storagePath, name }
}
const flush = () => new Promise((resolve) => setTimeout(resolve, 0))

function render(page: () => ReactNode): Element[] {
  fixture.index = 0
  const tree = elements(page())
  // ReviewPage renders its <Review> component: expand it.
  const review = tree.find((item) => typeof item.type === 'function' && item.type.name === 'Review')
  return review ? expand(review) : tree
}

beforeEach(() => {
  fixture.slots = []; fixture.index = 0
  fixture.downloadFileAs.mockClear(); fixture.fileUrlOf.mockClear()
})

describe('the saved name', () => {
  it('keeps an Arabic title and its spaces as they are, with no encoding', () => {
    expect(NAME('3')).toBe('إجراء كشف الإشارات_v3.pdf')
    expect(NAME('3')).not.toMatch(/%[0-9A-F]{2}/i)
  })
})

describe('SOP page (directory /sops/:id, any employee who may open it; admin /admin/sops/:id)', () => {
  it.each([
    ['an employee of the department', person('employee', []), false],
    ['an admin (admin portal)', person('admin', ['admin']), true],
  ])('%s: Export PDF and the viewer save the current version as "<title>_v3.pdf"', async (_, user, admin) => {
    fixture.user = user; fixture.sops = [sop()]; fixture.params = { id: 'sop-1' }
    const page = () => SopDetailPage({ admin })
    ;(buttonLabelled(render(page), 'Export PDF')!.props.onClick as () => void)()
    await flush()
    expect(saved()).toEqual({ path: 'org/author/0c8f1e2a-3.pdf', name: NAME('3') })
    // The embedded viewer: its toolbar is hidden, and without an inline viewer Export PDF takes its place.
    const viewer = render(page).find((item) => item.type === PdfViewer)!
    const download = viewer.props.download as { label: string; onDownload: () => void }
    expect(download.label).toBe('Export PDF')
    download.onDownload()
    await flush()
    expect(saved().name).toBe(NAME('3'))
    expect(fixture.downloadFileAs).toHaveBeenCalledTimes(2)
  })

  it('a Word file: Download Document saves "<title>_v<version>.docx"', async () => {
    fixture.user = person('employee', []); fixture.params = { id: 'sop-1' }
    fixture.sops = [sop({ version: '2', fileType: 'docx', fileName: 'upload-2.docx', versions: [version('1'), version('2', 'docx')] })]
    ;(buttonLabelled(render(() => SopDetailPage({})), 'Download Document')!.props.onClick as () => void)()
    await flush()
    expect(saved()).toEqual({ path: 'org/author/0c8f1e2a-2.docx', name: NAME('2', 'docx') })
  })
})

describe('Review page (/reviews/:id)', () => {
  it('an approver: Download and the viewer save the version under approval', async () => {
    fixture.user = person('approver', ['approver']); fixture.params = { id: 'sop-1' }
    fixture.sops = [sop({ status: 'in-approval', approvers: [{ userId: 'approver', decision: 'pending' }] })]
    ;(buttonLabelled(render(ReviewPage), 'Download')!.props.onClick as () => void)()
    await flush()
    expect(saved()).toEqual({ path: 'org/author/0c8f1e2a-3.pdf', name: NAME('3') })
    const viewer = render(ReviewPage).find((item) => item.type === PdfViewer)!
    ;(viewer.props.download as { onDownload: () => void }).onDownload()
    await flush()
    expect(saved().name).toBe(NAME('3'))
  })

  it('a reviewer of an earlier version (historical review): saves that version, "_v1", although the SOP is now v2', async () => {
    fixture.user = person('reviewer', ['reviewer']); fixture.params = { id: 'sop-1' }
    const round = { id: 'old-round', scope: 'internal' as const, version: '1', status: 'open' as const, requestedById: 'author', requestedAt: '2026-10-25T08:00:00Z', assignedDueDays: null,
      assignments: [{ id: 'old-task', userId: 'reviewer', decision: 'accepted' as const, assignedAt: '2026-10-25T08:00:00Z', acceptedAt: '2026-10-26T08:00:00Z', reviewDueAt: '2026-10-28T20:59:59.999Z', reviewDueDate: '2026-10-28', reviewDurationDays: 2 }] }
    const source = sop({ status: 'in-review', version: '2', fileName: 'upload-2.pdf', versions: [version('1'), version('2')],
      internalReviewRounds: [round, { ...round, id: 'new-round', version: '2', assignments: [{ ...round.assignments[0], id: 'new-task', userId: 'other' }] }],
      reviewers: [{ userId: 'other', decision: 'pending' }] })
    fixture.sops = visibleSops([source], fixture.user, [])
    ;(buttonLabelled(render(ReviewPage), 'Download')!.props.onClick as () => void)()
    await flush()
    expect(saved()).toEqual({ path: 'org/author/0c8f1e2a-1.pdf', name: NAME('1') })
  })
})

describe('SOP workflow page (/my-sops/:id, main author and co-authors): Version History', () => {
  const draft = () => sop({ status: 'draft', version: '3' })

  it.each([['the main author', 'author'], ['a co-author', 'coauthor']])('%s: each version downloads under its own number', async (_, id) => {
    fixture.user = person(id, ['author']); fixture.sops = [draft()]; fixture.params = { id: 'sop-1' }
    const history = render(SopWorkflowPage).find((item) => item.type === VersionHistory)!
    const rows = expand(history)
    for (const [number, ext] of [['1', 'pdf'], ['2', 'docx'], ['3', 'pdf']]) {
      const download = rows.find((item) => item.type === IconButton && item.props.label === `Download v${number}`)!
      ;(download.props.onClick as () => void)()
      await flush()
      // The page saves exactly what Version History names (old versions keep their number).
      expect(saved()).toEqual({ path: `org/author/0c8f1e2a-${number}.${ext}`, name: NAME(number, ext) })
    }
  })

  it('the preview of an old version has its own Download, saving that version ("_v1")', async () => {
    fixture.user = person('author', ['author']); fixture.sops = [draft()]; fixture.params = { id: 'sop-1' }
    const history = render(SopWorkflowPage).find((item) => item.type === VersionHistory)!
    ;(history.props.onPreview as (version: SopVersion, trigger: HTMLElement) => void)(draft().versions[0], {} as HTMLElement)
    await flush()
    const preview = render(SopWorkflowPage).find((item) => item.type === PreviewDialog)!
    const download = preview.props.download as { label: string; onDownload: () => void }
    expect(download.label).toBe('Download v1')
    download.onDownload()
    await flush()
    expect(saved()).toEqual({ path: 'org/author/0c8f1e2a-1.pdf', name: NAME('1') })
    // The preview itself never asks for a named (download) link.
    expect(fixture.fileUrlOf).toHaveBeenCalledWith(draft().versions[0])
  })
})
