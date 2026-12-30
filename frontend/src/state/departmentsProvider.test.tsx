import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { ReactElement } from 'react'
import type { Department, Division } from '../data/mock/types'
import { ORGANIZATION_CHANGED, organizationEvents } from '../services/organizationAdmin'
import type { DepartmentsStore } from './departmentsContext'
import { DepartmentsProvider } from './DepartmentsProvider'

/*
 * The shared departments and divisions store: the one source of every division and department list. It loads the
 * organization's active divisions (those with no departments included) with the departments, and reads both again
 * after a save, on window focus and every 30 seconds.
 */

type Slot = { value?: unknown; initialized?: boolean; dependencies?: unknown[]; cleanup?: () => void }
const host = vi.hoisted(() => ({
  slots: [] as Slot[], index: 0, effects: [] as (() => void)[], userId: 'admin-1',
  departments: vi.fn(), divisions: vi.fn(),
  loaded: undefined as undefined | { load: () => Promise<unknown>; onLoaded: (data: never) => void },
}))
vi.mock('../services/people', () => ({ fetchDepartments: host.departments, fetchDivisions: host.divisions }))
vi.mock('./sessionContext', () => ({ useSession: () => ({ user: host.userId ? { id: host.userId } : null }) }))
// The first load after sign-in is useLoadAfterSignIn's (tested on its own): here it is run by hand.
vi.mock('./useLoadAfterSignIn', () => ({
  useLoadAfterSignIn: (load: () => Promise<unknown>, onLoaded: (data: never) => void) => { host.loaded = { load, onLoaded }; return 'ready' },
}))
vi.mock('react', async (original) => {
  const react = await original<typeof import('react')>()
  const slot = () => host.slots[host.index++] ?? (host.slots[host.index - 1] = {})
  const same = (item: Slot, dependencies: unknown[]) => item.dependencies && dependencies.every((value, index) => Object.is(value, item.dependencies![index]))
  return {
    ...react,
    useState: (initial: unknown) => {
      const item = slot()
      if (!item.initialized) { item.value = initial; item.initialized = true }
      return [item.value, (next: unknown) => { item.value = typeof next === 'function' ? next(item.value) : next }]
    },
    useRef: (initial: unknown) => {
      const item = slot()
      if (!item.initialized) { item.value = { current: initial }; item.initialized = true }
      return item.value
    },
    useCallback: (callback: unknown, dependencies: unknown[]) => {
      const item = slot()
      if (!same(item, dependencies)) { item.value = callback; item.dependencies = dependencies }
      return item.value
    },
    useMemo: (create: () => unknown, dependencies: unknown[]) => {
      const item = slot()
      if (!same(item, dependencies)) { item.value = create(); item.dependencies = dependencies }
      return item.value
    },
    useEffect: (create: () => (() => void) | void, dependencies: unknown[]) => {
      const item = slot()
      if (same(item, dependencies)) return
      item.dependencies = dependencies
      host.effects.push(() => { item.cleanup?.(); item.cleanup = create() ?? undefined })
    },
  }
})
// A window for the focus listener and the 30-second timer; this file runs without a DOM.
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

function render(): DepartmentsStore {
  host.index = 0
  const element = DepartmentsProvider({ children: null }) as ReactElement<{ value: DepartmentsStore }>
  host.effects.splice(0).forEach((effect) => effect())
  return element.props.value
}
const flush = async () => { for (let i = 0; i < 5; i++) await Promise.resolve() }

const quality: Department = { id: 'qa', name: 'Quality Assurance', initials: 'QA', description: '', divisionId: 'quality', divisionName: 'Quality' }
const removed: Department = { ...quality, id: 'old', name: 'Old', removedAt: '2026-11-01T00:00:00Z' }
const QUALITY: Division = { id: 'quality', name: 'Quality' }
const TEST: Division = { id: 'test', name: 'test' }

beforeEach(() => {
  host.slots.forEach((slot) => slot.cleanup?.())
  host.slots = []; host.effects = []; host.index = 0; host.userId = 'admin-1'; host.loaded = undefined
  host.departments.mockReset(); host.divisions.mockReset()
})

describe('the shared departments and divisions store', () => {
  it('loads the departments and the active divisions together, the empty ones included', async () => {
    host.departments.mockResolvedValue([quality, removed])
    host.divisions.mockResolvedValue([QUALITY, TEST])
    render()
    host.loaded!.onLoaded((await host.loaded!.load()) as never)
    const store = render()
    expect(store.activeDivisions).toEqual([QUALITY, TEST])
    expect(store.activeDepartments).toEqual([quality])
    expect(store.departments).toEqual([quality, removed])
  })

  it('reads both again after a save, on window focus and every 30 seconds', async () => {
    host.departments.mockResolvedValue([quality])
    host.divisions.mockResolvedValue([QUALITY])
    render()
    host.loaded!.onLoaded((await host.loaded!.load()) as never)
    render()
    expect([...win.timers.values()].map((timer) => timer.ms)).toEqual([30000])

    // A division added in this tab (Divisions and Departments).
    host.divisions.mockResolvedValue([QUALITY, TEST])
    organizationEvents.dispatchEvent(new Event(ORGANIZATION_CHANGED))
    await flush()
    expect(render().activeDivisions).toEqual([QUALITY, TEST])

    // Renamed by another admin: seen on focus.
    host.divisions.mockResolvedValue([QUALITY, { ...TEST, name: 'Testing' }])
    win.events.dispatchEvent(new Event('focus'))
    await flush()
    expect(render().activeDivisions).toEqual([QUALITY, { id: 'test', name: 'Testing' }])

    // Deleted: gone after the next 30-second read.
    host.divisions.mockResolvedValue([QUALITY])
    ;[...win.timers.values()][0].run()
    await flush()
    expect(render().activeDivisions).toEqual([QUALITY])
    expect(host.divisions).toHaveBeenCalledTimes(4)
    expect(host.departments).toHaveBeenCalledTimes(4)
  })

  it('keeps the same lists when a read changed nothing, and what it shows when a read fails', async () => {
    host.departments.mockResolvedValue([quality])
    host.divisions.mockResolvedValue([QUALITY])
    render()
    host.loaded!.onLoaded((await host.loaded!.load()) as never)
    const before = render()
    host.departments.mockResolvedValue([{ ...quality }])
    host.divisions.mockResolvedValue([{ ...QUALITY }])
    win.events.dispatchEvent(new Event('focus'))
    await flush()
    const after = render()
    expect(after.activeDivisions).toBe(before.activeDivisions)
    expect(after.departments).toBe(before.departments)
    host.divisions.mockRejectedValue(new Error('offline'))
    win.events.dispatchEvent(new Event('focus'))
    await flush()
    expect(render().activeDivisions).toEqual([QUALITY])
  })

  it('stops reading when signed out', () => {
    render()
    expect(win.timers.size).toBe(1)
    host.userId = ''
    render()
    expect(win.timers.size).toBe(0)
    win.events.dispatchEvent(new Event('focus'))
    organizationEvents.dispatchEvent(new Event(ORGANIZATION_CHANGED))
    expect(host.divisions).not.toHaveBeenCalled()
  })
})
