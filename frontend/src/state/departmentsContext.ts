import { createContext, useContext } from 'react'
import type { Department, DepartmentId, DepartmentWorkflowConfiguration, Division, User } from '../data/mock/types'
import type { DepartmentInput, DepartmentRulesData } from '../lib/departmentAdmin'
import type { LoadStatus } from './useLoadAfterSignIn'

/** Who is acting (must be an active admin among `users`). */
export interface DepartmentActor {
  actorId: string
  users: User[]
}

export interface DepartmentsStore {
  /** Whether the departments have been loaded from the database (after sign-in). */
  status: LoadStatus
  /** Every department, removed ones included (their names stay on old requests). */
  departments: Department[]
  /** Departments in use (not removed): every list, select and page. */
  activeDepartments: Department[]
  /**
   * The organization's active divisions, by name, those with no departments yet included: the one source of
   * every division list (filters, Add / Edit Staff). Each list decides whether to show the empty ones.
   */
  activeDivisions: Division[]
  /** A department by id, removed or not. */
  getDepartment: (id: DepartmentId | undefined) => Department | undefined
  /** A department's name ('' if unknown). */
  nameOf: (id: DepartmentId | undefined) => string
  /**
   * Reloads the departments and divisions from the database. Called after an admin saves or deletes a
   * division or department through the management RPCs, and on window focus and every 30 seconds, so every
   * screen shows the saved lists (changes from another tab or admin included) without a page reload.
   */
  reload: () => Promise<void>

  // Admin actions (PBI 13). Each checks the rules in lib/departmentAdmin.ts and throws if not allowed.
  /** Adds a department (valid, unique name and initials) and returns it. */
  addDepartment: (input: DepartmentInput, actor: DepartmentActor) => Department
  /** Changes the name, initials and description; the id never changes. */
  updateDepartment: (id: DepartmentId, input: DepartmentInput, actor: DepartmentActor) => void
  configureWorkflow: (id: DepartmentId, input: DepartmentWorkflowConfiguration, actor: DepartmentActor) => void
  /** Removes an empty department (no members, SOPs, access or pending requests). */
  removeDepartment: (id: DepartmentId, actor: DepartmentActor & DepartmentRulesData) => void
}

/** How often the departments and divisions are read again while the app is open (as Divisions and Departments). */
export const ORGANIZATION_RELOAD_MS = 30000

export const DepartmentsContext = createContext<DepartmentsStore | null>(null)

/** Access the shared departments store. Must be used inside <DepartmentsProvider>. */
export function useDepartments(): DepartmentsStore {
  const store = useContext(DepartmentsContext)
  if (!store) throw new Error('useDepartments must be used inside <DepartmentsProvider>')
  return store
}
