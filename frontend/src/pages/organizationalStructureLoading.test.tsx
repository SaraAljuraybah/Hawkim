import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { ReactElement } from 'react'
import type { OrganizationHierarchy } from '../services/organization'
import { ORGANIZATION_CHANGED, organizationEvents } from '../services/organizationAdmin'
import { OrganizationalStructurePage, type OrganizationLoadState } from './OrganizationalStructurePage'

type Slot = { value?: unknown; initialized?: boolean; dependencies?: unknown[]; cleanup?: () => void }
const host = vi.hoisted(() => ({ slots: [] as Slot[], index: 0, effects: [] as (() => void)[], userId: 'admin-1', load: vi.fn() }))
vi.mock('../services/organization', () => ({ fetchOrganization: host.load }))
vi.mock('../state/sessionContext', () => ({ useCurrentUser: () => ({ id: host.userId }) }))
vi.mock('../hooks/useDocumentTitle', () => ({ useDocumentTitle: () => {} }))
// The heading's organization name is loaded by its own hook (not part of these hook-by-hook checks).
vi.mock('../hooks/useOrganizationName', () => ({ useOrganizationName: () => ({ status: 'ready', name: null, set: () => {} }) }))
// Same deterministic hook-host approach used by the existing provider tests.
vi.mock('react', async (original) => {
  const react = await original<typeof import('react')>()
  const slot = () => host.slots[host.index++] ?? (host.slots[host.index - 1] = {})
  return {
    ...react,
    useState: (initial: unknown) => {
      const item = slot()
      if (!item.initialized) { item.value = initial; item.initialized = true }
      return [item.value, (next: unknown) => { item.value = typeof next === 'function' ? next(item.value) : next }]
    },
    useEffect: (create: () => (() => void), dependencies: unknown[]) => {
      const item = slot()
      if (item.dependencies && dependencies.every((value, index) => Object.is(value, item.dependencies![index]))) return
      item.dependencies = dependencies
      host.effects.push(() => { item.cleanup?.(); item.cleanup = create() })
    },
  }
})
// A window for the page's refresh listeners (focus, and the 30-second timer); this file runs without a DOM.
const win = vi.hoisted(() => {
  const events = new EventTarget()
  const timers = new Map<number, { run: () => void; ms: number }>()
  let next = 0
  return {
    events, timers,
    stub: {
      addEventListener: (type: string, listener: EventListener) => events.addEventListener(type, listener),
      removeEventListener: (type: string, listener: EventListener) => events.removeEventListener(type, listener),
      setInterval: (run: () => void, ms: number) => { timers.set(++next, { run, ms }); return next },
      clearInterval: (id: number) => { timers.delete(id) },
    },
  }
})
vi.stubGlobal('window', win.stub)
function render() {
  host.index = 0
  const page = OrganizationalStructurePage({})
  const content = page.props.children[2] as ReactElement<{ state: OrganizationLoadState; reload: () => void }>
  host.effects.splice(0).forEach((effect) => effect())
  return content.props
}
const flush = async () => { await Promise.resolve(); await Promise.resolve() }
const snapshot: OrganizationHierarchy = {
  organization: null, divisions: [], departments: [
    { id: 'a', name: 'A', divisionId: null, employees: [{ id: 'u', name: 'Persisted name', initials: 'PN', email: 'persisted@test.invalid', permissions: ['author'] }] },
    { id: 'b', name: 'B', divisionId: null, employees: [] },
  ],
}
beforeEach(() => {
  host.slots.forEach((slot) => slot.cleanup?.())
  host.slots = []; host.effects = []; host.index = 0; host.userId = 'admin-1'
  host.load.mockReset()
})

describe('organization loading and refetching', () => {
  it('automatically loads once on opening and fetches again when the page is reopened', async () => {
    host.load.mockResolvedValue(snapshot)
    expect(render().state.status).toBe('loading')
    await flush()
    expect(render().state).toEqual({ status: 'ready', hierarchy: snapshot })
    render()
    expect(host.load).toHaveBeenCalledTimes(1)
    host.slots.forEach((slot) => slot.cleanup?.())
    host.slots = []
    expect(render().state.status).toBe('loading')
    await flush()
    expect(render().state).toEqual({ status: 'ready', hierarchy: snapshot })
    expect(host.load).toHaveBeenCalledTimes(2)
  })
  it('shows API failures and retries through the actual page handler', async () => {
    host.load.mockRejectedValueOnce(new Error('offline')).mockResolvedValueOnce(snapshot)
    expect(render().state.status).toBe('loading')
    await flush()
    const failed = render()
    expect(failed.state.status).toBe('error')
    failed.reload()
    expect(render().state.status).toBe('loading')
    await flush()
    expect(render().state).toEqual({ status: 'ready', hierarchy: snapshot })
    expect(host.load).toHaveBeenCalledTimes(2)
  })
  it('replaces assignments, counts, names and permissions on refetch', async () => {
    const changed = structuredClone(snapshot)
    changed.departments[1].employees = [{ ...changed.departments[0].employees[0], name: 'Renamed employee', permissions: ['author', 'reviewer'] }]
    changed.departments[0].employees = []
    host.load.mockResolvedValueOnce(snapshot).mockResolvedValueOnce(changed)
    render(); await flush()
    expect(render().state).toEqual({ status: 'ready', hierarchy: snapshot })
    render().reload(); render(); await flush()
    expect(render().state).toEqual({ status: 'ready', hierarchy: changed })
  })
  it('discards late responses and hides data when the signed-in identity changes', async () => {
    let finish!: (value: OrganizationHierarchy) => void
    host.load.mockImplementationOnce(() => new Promise((resolve) => { finish = resolve })).mockResolvedValueOnce({ ...snapshot, departments: [] })
    render()
    host.userId = 'admin-2'
    expect(render().state.status).toBe('loading')
    finish(snapshot)
    await flush()
    expect(render().state).toEqual({ status: 'ready', hierarchy: { ...snapshot, departments: [] } })
  })

  it('reads the structure again without a loading screen after a save, on focus and every 30 seconds', async () => {
    const renamed = { ...snapshot, divisions: [{ id: 'test', name: 'test', email: null }] }
    host.load.mockResolvedValue(snapshot)
    render(); await flush()
    expect(render().state).toEqual({ status: 'ready', hierarchy: snapshot })
    // A division saved in this tab.
    host.load.mockResolvedValueOnce(renamed)
    organizationEvents.dispatchEvent(new Event(ORGANIZATION_CHANGED))
    expect(render().state).toEqual({ status: 'ready', hierarchy: snapshot })
    await flush()
    expect(render().state).toEqual({ status: 'ready', hierarchy: renamed })
    // Window focus (a change in another tab, or by another admin).
    host.load.mockResolvedValueOnce(snapshot)
    win.events.dispatchEvent(new Event('focus'))
    await flush()
    expect(render().state).toEqual({ status: 'ready', hierarchy: snapshot })
    // Every 30 seconds.
    const timers = [...win.timers.values()]
    expect(timers.map((timer) => timer.ms)).toEqual([30000])
    host.load.mockResolvedValueOnce(renamed)
    timers[0].run()
    await flush()
    expect(render().state).toEqual({ status: 'ready', hierarchy: renamed })
  })

  it('keeps what it shows when a background read fails, and stops listening when it closes', async () => {
    host.load.mockResolvedValueOnce(snapshot).mockRejectedValueOnce(new Error('offline'))
    render(); await flush()
    win.events.dispatchEvent(new Event('focus'))
    await flush()
    expect(render().state).toEqual({ status: 'ready', hierarchy: snapshot })
    host.slots.forEach((slot) => slot.cleanup?.())
    expect(win.timers.size).toBe(0)
    const calls = host.load.mock.calls.length
    win.events.dispatchEvent(new Event('focus'))
    organizationEvents.dispatchEvent(new Event(ORGANIZATION_CHANGED))
    expect(host.load).toHaveBeenCalledTimes(calls)
  })
})
