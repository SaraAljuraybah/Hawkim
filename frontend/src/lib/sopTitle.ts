/**
 * Shared title validation for Add SOP, Edit SOP Details and the draft mutation. 100 is the live database's limit
 * (sops_title_check: trimmed, 1 to 100 characters; create_sop and update_sop_details check the same, as applied with
 * 20261208140000). Real SOP titles reach 65 characters ("Establishment and Maintenance of Pharmacovigilance
 * Quality System"), well within it.
 */
export const SOP_TITLE_MAX = 100

export function sopTitleProblem(value: string): 'required' | 'too-long' | undefined {
  if (!value.trim()) return 'required'
  return value.length > SOP_TITLE_MAX ? 'too-long' : undefined
}

/** Titles as the database compares them (sop_title_key, 20261208140000): trimmed, ignoring case, runs of spaces as one. */
export const sameSopTitle = (a: string, b: string) =>
  a.trim().replace(/\s+/g, ' ').toLowerCase() === b.trim().replace(/\s+/g, ' ').toLowerCase()

/**
 * A save refused because another SOP of the organization that isn't deleted already has this title (create_sop /
 * update_sop_details / the sops_title_guard trigger: 'sop_title_taken', 23505, 20261208140000). Shown under Title.
 */
export class SopTitleTakenError extends Error {
  constructor() {
    super('sop_title_taken')
    this.name = 'SopTitleTakenError'
  }
}

/** The database's refusal of a title already used, from a Supabase error. */
export const isSopTitleTaken = (error: { code?: string; message?: string }) => error.code === '23505' && error.message === 'sop_title_taken'
