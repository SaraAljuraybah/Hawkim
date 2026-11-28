import { beforeEach, describe, expect, it, vi } from 'vitest'
import { renderToStaticMarkup } from 'react-dom/server'
import type { GuidelineVersion } from '../data/mock/types'
import { GuidelineError } from '../services/guidelines'
import { GuidelinesProvider } from './GuidelinesProvider'
import { useGuidelines, type GuidelinesStore } from './guidelinesContext'

// Rawaa-like versions: 3.1 (published, not current, no check used it) and 3.2 (the current one).
const v31: GuidelineVersion = {
  id: 'uuid-31', title: 'SFDA GVP', version: '3.1', effectiveDate: '2026-11-28', fileName: 'gvp31.pdf', addedAt: '2026-11-28T21:13:01Z',
  storagePath: 'org/files/31.pdf', requirements: [], usedByChecks: false,
}
const v32: GuidelineVersion = { ...v31, id: 'uuid-32', version: '3.2', addedAt: '2026-11-28T21:59:55Z', storagePath: 'org/files/32.pdf' }

const service = vi.hoisted(() => ({
  deletePublishedGuidelineVersion: vi.fn(),
  deleteAddedGuidelineVersion: vi.fn(),
  removeGuidelineFile: vi.fn(async () => {}),
  removeGuidelineIndex: vi.fn(async () => {}),
}))
vi.mock('../services/guidelines', async (importOriginal) => ({ ...(await importOriginal<typeof import('../services/guidelines')>()), ...service }))
vi.mock('../services/compliance', () => ({ fetchGuidelineVersions: vi.fn(async () => [v31, v32]) }))
// Not an admin: the added versions aren't read (nothing in this test needs them).
vi.mock('./sessionContext', () => ({ useSession: () => ({ user: { id: 'admin', permissions: [] } }) }))
// The published versions, loaded straight away (no effects run in a static render).
vi.mock('./useLoadAfterSignIn', async () => {
  const { useRef } = await import('react')
  return {
    useLoadAfterSignIn: (_load: unknown, onLoaded: (data: GuidelineVersion[]) => void) => {
      const loaded = useRef(false)
      if (!loaded.current) {
        loaded.current = true
        onLoaded([v31, v32])
      }
      return 'ready'
    },
  }
})

/** The store the provider gives, with 3.1 and 3.2 loaded. */
function store(): GuidelinesStore {
  const found: GuidelinesStore[] = []
  function Grab() {
    found.push(useGuidelines())
    return null
  }
  renderToStaticMarkup(<GuidelinesProvider><Grab /></GuidelinesProvider>)
  return found.at(-1)!
}

beforeEach(() => vi.clearAllMocks())

describe('deleting a GVP version', () => {
  it('deletes a published version with delete_guideline_version, then removes its PDF and its index', async () => {
    service.deletePublishedGuidelineVersion.mockResolvedValue({ storagePath: 'org/files/31.pdf', indexPath: 'org/versions/draft-31' })
    expect(await store().deleteVersion('uuid-31')).toBe('deleted')
    expect(service.deletePublishedGuidelineVersion).toHaveBeenCalledWith('uuid-31')
    expect(service.deleteAddedGuidelineVersion).not.toHaveBeenCalled()
    expect(service.removeGuidelineFile).toHaveBeenCalledWith('org/files/31.pdf')
    expect(service.removeGuidelineIndex).toHaveBeenCalledWith('org/versions/draft-31')
  })

  it('removes nothing when the database refuses (the current version, or one a check used), and says why', async () => {
    service.deletePublishedGuidelineVersion.mockRejectedValue(new GuidelineError('current', 'The current version can\'t be deleted'))
    await expect(store().deleteVersion('uuid-32')).rejects.toMatchObject({ reason: 'current' })
    service.deletePublishedGuidelineVersion.mockRejectedValue(new GuidelineError('used', 'Used'))
    await expect(store().deleteVersion('uuid-31')).rejects.toMatchObject({ reason: 'used' })
    expect(service.removeGuidelineFile).not.toHaveBeenCalled()
    expect(service.removeGuidelineIndex).not.toHaveBeenCalled()
  })

  it('still deletes an added version with delete_guideline_draft', async () => {
    service.deleteAddedGuidelineVersion.mockResolvedValue({ outcome: 'deleted', storagePath: 'org/files/draft.pdf' })
    expect(await store().deleteVersion('draft-40')).toBe('deleted')
    expect(service.deleteAddedGuidelineVersion).toHaveBeenCalledWith('draft-40')
    expect(service.deletePublishedGuidelineVersion).not.toHaveBeenCalled()
    expect(service.removeGuidelineFile).toHaveBeenCalledWith('org/files/draft.pdf')
    expect(service.removeGuidelineIndex).not.toHaveBeenCalled()
  })
})
