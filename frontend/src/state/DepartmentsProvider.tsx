import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { validateWorkflowConfiguration } from '../lib/reviewFlow'
import type { Department, DepartmentId, Division } from '../data/mock/types'
import {
  departmentIdFor,
  normalizeDepartment,
  removalBlockers,
  validateDepartment,
  type DepartmentInput,
} from '../lib/departmentAdmin'
import { DepartmentsContext, ORGANIZATION_RELOAD_MS, type DepartmentActor, type DepartmentsStore } from './departmentsContext'
import { useLoadAfterSignIn } from './useLoadAfterSignIn'
import { fetchDepartments, fetchDivisions } from '../services/people'
import { ORGANIZATION_CHANGED, organizationEvents } from '../services/organizationAdmin'
import { useSession } from './sessionContext'

/** Refuses anyone who isn't an active admin. */
function assertAdmin({ actorId, users }: DepartmentActor) {
  const actor = users.find((user) => user.id === actorId && !user.deletedAt)
  if (!actor?.permissions.includes('admin')) throw new Error('Only an admin can manage departments')
}

/** The departments and the active divisions, read together. */
async function fetchUnits(): Promise<{ departments: Department[]; divisions: Division[] }> {
  const [departments, divisions] = await Promise.all([fetchDepartments(), fetchDivisions()])
  return { departments, divisions }
}

/**
 * Departments and divisions store shared by the employee screens and the admin portal: the one source of
 * every division and department list. They are loaded from the database after sign-in, and again whenever an
 * admin saves or deletes one through the management RPCs, on window focus and every 30 seconds (see reload).
 * The older admin actions below (add/update/configure/remove) still only change this
 * tab's copy; the admin department pages no longer call add/update.
 * Must be inside <SessionProvider>.
 */
export function DepartmentsProvider({ children }: { children: ReactNode }) {
  const [departments, setDepartments] = useState<Department[]>([])
  const [activeDivisions, setActiveDivisions] = useState<Division[]>([])
  // The latest list (as in the other stores): actions check against it, not the last render.
  const latestRef = useRef<Department[]>(departments)
  const commit = useCallback((next: Department[]) => {
    latestRef.current = next
    setDepartments(next)
  }, [])
  // A read that changed nothing keeps the same lists, so the screens don't render again every 30 seconds.
  const divisionsRef = useRef<Division[]>(activeDivisions)
  const commitUnits = useCallback((units: { departments: Department[]; divisions: Division[] }) => {
    if (JSON.stringify(units.departments) !== JSON.stringify(latestRef.current)) commit(units.departments)
    if (JSON.stringify(units.divisions) !== JSON.stringify(divisionsRef.current)) {
      divisionsRef.current = units.divisions
      setActiveDivisions(units.divisions)
    }
  }, [commit])
  const status = useLoadAfterSignIn(fetchUnits, commitUnits)
  const userId = useSession().user?.id ?? ''
  const latestUserRef = useRef(userId)

  // Departments saved or deleted through the management RPCs (services/organizationAdmin)
  // are read back from the database, so this list never diverges from what was saved.
  // A reply that arrives after sign-out or a user switch is ignored.
  const reload = useCallback(async () => {
    if (!userId) return
    const loaded = await fetchUnits()
    if (latestUserRef.current === userId) commitUnits(loaded)
  }, [commitUnits, userId])
  // Read again after a save in this tab, when the window gets focus (a change in another tab or by another
  // admin), and every 30 seconds while signed in. A failed read keeps the lists shown; the next one tries again.
  useEffect(() => {
    latestUserRef.current = userId
    if (!userId) return
    const changed = () => { void reload().catch(() => { /* the next change, focus or timer loads again */ }) }
    organizationEvents.addEventListener(ORGANIZATION_CHANGED, changed)
    window.addEventListener('focus', changed)
    const timer = window.setInterval(changed, ORGANIZATION_RELOAD_MS)
    return () => {
      organizationEvents.removeEventListener(ORGANIZATION_CHANGED, changed)
      window.removeEventListener('focus', changed)
      window.clearInterval(timer)
    }
  }, [reload, userId])

  const activeDepartments = useMemo(() => departments.filter((department) => !department.removedAt), [departments])
  const getDepartment = useCallback(
    (id: DepartmentId | undefined) => departments.find((department) => department.id === id),
    [departments],
  )
  const nameOf = useCallback((id: DepartmentId | undefined) => getDepartment(id)?.name ?? '', [getDepartment])

  const assertValid = (input: DepartmentInput, editingId?: DepartmentId) => {
    const problems = validateDepartment(input, latestRef.current, editingId)
    if (Object.values(problems).some(Boolean)) throw new Error('The department is not valid')
  }

  const addDepartment = useCallback(
    (input: DepartmentInput, actor: DepartmentActor) => {
      assertAdmin(actor)
      assertValid(input)
      const values = normalizeDepartment(input)
      const created: Department = { id: departmentIdFor(values.name, latestRef.current), ...values }
      commit([...latestRef.current, created])
      return created
    },
    [commit],
  )

  const updateDepartment = useCallback(
    (id: DepartmentId, input: DepartmentInput, actor: DepartmentActor) => {
      assertAdmin(actor)
      if (!latestRef.current.some((department) => department.id === id && !department.removedAt)) {
        throw new Error(`Unknown department ${id}`)
      }
      assertValid(input, id)
      const values = normalizeDepartment(input)
      commit(latestRef.current.map((department) => (department.id === id ? { ...department, ...values } : department)))
    },
    [commit],
  )

  const configureWorkflow = useCallback<DepartmentsStore['configureWorkflow']>((id, input, actor) => {
    assertAdmin(actor)
    if (!latestRef.current.some((d) => d.id === id && !d.removedAt)) throw new Error('Unknown department')
    const values = validateWorkflowConfiguration(input, actor.users)
    commit(latestRef.current.map((department) => department.id === id ? { ...department, ...values } : department))
  }, [commit])

  const removeDepartment = useCallback<DepartmentsStore['removeDepartment']>(
    (id, context) => {
      assertAdmin(context)
      if (!latestRef.current.some((department) => department.id === id && !department.removedAt)) {
        throw new Error(`Unknown department ${id}`)
      }
      if (removalBlockers(id, context).length > 0) throw new Error('This department can’t be removed now')
      const removedAt = new Date().toISOString()
      commit(latestRef.current.map((department) => (department.id === id ? { ...department, removedAt } : department)))
    },
    [commit],
  )

  const store = useMemo<DepartmentsStore>(
    () => ({ status, departments, activeDepartments, activeDivisions, getDepartment, nameOf, reload, addDepartment, updateDepartment, configureWorkflow, removeDepartment }),
    [status, departments, activeDepartments, activeDivisions, getDepartment, nameOf, reload, addDepartment, updateDepartment, configureWorkflow, removeDepartment],
  )

  return <DepartmentsContext.Provider value={store}>{children}</DepartmentsContext.Provider>
}
