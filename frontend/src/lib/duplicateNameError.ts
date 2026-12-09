import { organizationAdminEn as text } from '../content/organizationAdmin.en'

/**
 * A save refused because another active division or department of the organization already has this name
 * (save_division / save_department, errcode 23505). Shown under the Name field, not as a form error.
 * 'unit': a department and a division (or a name differing only in runs of spaces) ('name_in_use_unit', 20261208160000).
 * Kept apart from services/organizationAdmin so the dialogs can tell it apart even where that module is mocked.
 */
export class DuplicateNameError extends Error {
  readonly entity: 'division' | 'department' | 'unit'
  constructor(entity: 'division' | 'department' | 'unit') {
    super(entity === 'division' ? text.duplicateDivisionName : entity === 'department' ? text.duplicateDepartmentName : text.duplicateUnitName)
    this.name = 'DuplicateNameError'
    this.entity = entity
  }
}

/**
 * A division save refused because another active division of the organization already has this email
 * (save_division / divisions_organization_email_unique, errcode 23505, 20261206160000). Shown under the Email field.
 */
export class DuplicateDivisionEmailError extends Error {
  constructor() {
    super(text.duplicateDivisionEmail)
    this.name = 'DuplicateDivisionEmailError'
  }
}

/**
 * A department or division save refused because another active department or division of the organization already
 * has this email (save_department / save_division / guard_unit_email: 'email_in_use_unit', 23505, 20261208130000).
 * Shown under the Email field.
 */
export class DuplicateUnitEmailError extends Error {
  constructor() {
    super(text.duplicateUnitEmail)
    this.name = 'DuplicateUnitEmailError'
  }
}

/** The same name (or email) as saved and compared by the database: trimmed, ignoring case. */
export const sameName = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase()
