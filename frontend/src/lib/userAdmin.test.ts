import { describe, expect, it } from 'vitest'
import type { Permission, Sop, User } from '../data/mock/types'
import type { SopStatus } from '../types/status'
import { changesEmail, changesPermissions, deleteBlockers, departmentsInDivision, divisionOptions, normalizePhone, permissionChangeBlockers, POSITION_MAX, staffDivisionChoices, userFormValues, validateNewUser, type AdminContext } from './userAdmin'

/** A user in IT with these permissions. */
function user(id: string, permissions: Permission[]): User {
  return {
    id,
    name: id,
    email: `${id}@hawkim.demo`,
    initials: id.slice(0, 2).toUpperCase(),
    departmentId: 'information-technology',
    permissions,
  }
}

/** An SOP by Sara with this status and these people. */
function sop(code: string, status: SopStatus, people: Partial<Pick<Sop, 'authorId' | 'coAuthorIds' | 'reviewers' | 'approvers'>> = {}): Sop {
  return {
    id: code.toLowerCase(),
    code,
    title: code,
    departmentId: 'information-technology',
    version: '1',
    status,
    lastUpdated: '2026-01-01',
    authorId: 'sara',
    coAuthorIds: [],
    fileName: `${code}.pdf`,
    fileType: 'pdf',
    reviewers: [],
    approvers: [],
    versions: [],
    comments: [],
    timeline: [],
    complianceChecks: [],
    ...people,
  }
}

const nouf = user('nouf', ['admin'])
const sara = user('sara', ['author'])
const reem = user('reem', ['author'])
const noura = user('noura', ['reviewer'])
const huda = user('huda', ['approver'])
const lama = user('lama', ['reviewer'])

/** Nouf (the only admin) acting, with these SOPs. */
function asNouf(sops: Sop[], users: User[] = [nouf, sara, reem, noura, huda, lama]): AdminContext {
  return { actorId: nouf.id, users, sops }
}

const kinds = (blockers: { kind: string }[]) => blockers.map((blocker) => blocker.kind)
const blockingCodes = (blockers: ReturnType<typeof deleteBlockers>) =>
  blockers.flatMap((blocker) => (blocker.kind === 'in-use' ? blocker.sops.map((item) => item.code) : []))

describe('the admin can’t lock themselves out', () => {
  it('refuses deleting yourself', () => {
    expect(kinds(deleteBlockers(nouf, asNouf([])))).toEqual(['self-delete'])
  })

  it('refuses removing your own Admin permission', () => {
    expect(kinds(permissionChangeBlockers(nouf, [], asNouf([])))).toEqual(['self-admin'])
  })
})

describe('at least one admin must always exist', () => {
  // Another admin (Huda, temporarily an admin) is acting; Nouf would be the last one left.
  const hudaAdmin = user('huda', ['admin'])
  const context: AdminContext = { actorId: hudaAdmin.id, users: [nouf, sara], sops: [] }

  it('refuses removing Admin from the last admin, or deleting them', () => {
    expect(kinds(permissionChangeBlockers(nouf, [], context))).toEqual(['last-admin'])
    expect(kinds(deleteBlockers(nouf, context))).toEqual(['last-admin'])
  })

  it('allows it while another admin remains', () => {
    const withTwoAdmins: AdminContext = { ...context, users: [nouf, hudaAdmin, sara] }
    expect(permissionChangeBlockers(nouf, [], withTwoAdmins)).toEqual([])
    expect(deleteBlockers(nouf, withTwoAdmins)).toEqual([])
  })

  it('doesn’t count deleted admins', () => {
    const deletedAdmin = { ...hudaAdmin, deletedAt: '2026-01-01T00:00:00Z' }
    expect(kinds(permissionChangeBlockers(nouf, [], { ...context, users: [nouf, deletedAdmin] }))).toEqual(['last-admin'])
  })
})

describe('Author is in use while they author or co-author an unpublished SOP', () => {
  it('blocks removing Author for the author and the co-author of a draft', () => {
    const sops = [sop('SOP-001', 'draft', { authorId: 'sara', coAuthorIds: ['reem'] })]
    expect(blockingCodes(permissionChangeBlockers(sara, [], asNouf(sops)))).toEqual(['SOP-001'])
    expect(blockingCodes(permissionChangeBlockers(reem, [], asNouf(sops)))).toEqual(['SOP-001'])
  })

  it('blocks at every unpublished status, but not once published', () => {
    for (const status of ['draft', 'in-review', 'returned', 'in-approval', 'approved'] as const) {
      expect(permissionChangeBlockers(sara, [], asNouf([sop('SOP-001', status)]))).not.toEqual([])
    }
    expect(permissionChangeBlockers(sara, [], asNouf([sop('SOP-001', 'published')]))).toEqual([])
  })

  it('only blocks removing, never keeping or adding permissions', () => {
    const sops = [sop('SOP-001', 'draft')]
    expect(permissionChangeBlockers(sara, ['author', 'reviewer'], asNouf(sops))).toEqual([])
  })
})

describe('Reviewer and Approver are in use while assigned to an SOP still in the workflow', () => {
  const statuses = ['in-review', 'in-approval', 'returned', 'approved'] as const
  const decisionsOf = { reviewer: ['pending', 'completed', 'returned'], approver: ['pending', 'approved', 'returned'] } as const

  it('blocks removing Reviewer at every such status, whatever the reviewer decided', () => {
    for (const status of statuses) {
      for (const decision of decisionsOf.reviewer) {
        const sops = [sop('SOP-001', status, { reviewers: [{ userId: 'noura', decision }] })]
        expect(blockingCodes(permissionChangeBlockers(noura, [], asNouf(sops))), `${status}, ${decision}`).toEqual(['SOP-001'])
      }
    }
  })

  it('blocks removing Approver at every such status, whatever the approver decided', () => {
    for (const status of statuses) {
      for (const decision of decisionsOf.approver) {
        const sops = [sop('SOP-001', status, { approvers: [{ userId: 'huda', decision }] })]
        expect(blockingCodes(permissionChangeBlockers(huda, [], asNouf(sops))), `${status}, ${decision}`).toEqual(['SOP-001'])
      }
    }
  })

  it('doesn’t block once the SOP is published', () => {
    const sops = [
      sop('SOP-001', 'published', {
        reviewers: [{ userId: 'noura', decision: 'completed' }],
        approvers: [{ userId: 'huda', decision: 'approved' }],
      }),
    ]
    expect(permissionChangeBlockers(noura, [], asNouf(sops))).toEqual([])
    expect(permissionChangeBlockers(huda, [], asNouf(sops))).toEqual([])
  })
})

describe('deleting users', () => {
  it('allows deleting Noura while she is assigned as a reviewer on unpublished SOPs', () => {
    const sops = [
      sop('SOP-081', 'returned', { reviewers: [{ userId: 'noura', decision: 'returned' }] }),
      sop('SOP-082', 'in-approval', { reviewers: [{ userId: 'noura', decision: 'completed' }] }),
      sop('SOP-017', 'published', { reviewers: [{ userId: 'noura', decision: 'completed' }] }),
    ]
    expect(deleteBlockers(noura, asNouf(sops))).toEqual([])
    // Removing her Reviewer permission is still refused while she is assigned.
    expect(blockingCodes(permissionChangeBlockers(noura, [], asNouf(sops)))).toEqual(['SOP-081', 'SOP-082'])
  })

  it('allows deleting an author or approver of unpublished SOPs too', () => {
    const sops = [sop('SOP-081', 'draft', { authorId: 'noura' }), sop('SOP-082', 'in-approval', { approvers: [{ userId: 'noura', decision: 'pending' }] })]
    expect(deleteBlockers(user('noura', ['author', 'approver']), asNouf(sops))).toEqual([])
  })

  it('allows deleting a user who isn’t assigned to anything in progress', () => {
    const sops = [
      sop('SOP-081', 'returned', { reviewers: [{ userId: 'noura', decision: 'returned' }] }),
      sop('SOP-017', 'published', { reviewers: [{ userId: 'lama', decision: 'completed' }] }),
    ]
    expect(deleteBlockers(lama, asNouf(sops))).toEqual([])
  })
})

describe('the division of a new user', () => {
  const user = { name: 'Rana', email: 'rana@hawkim.demo', phone: '+966512345678', position: 'Analyst', departmentId: 'home', permissions: [] }
  const departments = [{ id: 'home', divisionId: 'Medical Division' }, { id: 'plain' }, { id: 'lab', divisionId: 'Clinical Division' }]

  it('lists each division by name, with no "No Division" choice', () => {
    expect(divisionOptions(departments)).toEqual(['Clinical Division', 'Medical Division'])
    expect(divisionOptions([{ divisionId: 'Medical Division' }, { divisionId: 'Medical Division' }])).toEqual(['Medical Division'])
    expect(divisionOptions([])).toEqual([])
  })

  it('lists only the departments of the chosen division, none until one is chosen', () => {
    expect(departmentsInDivision(departments, 'Medical Division').map((item) => item.id)).toEqual(['home'])
    expect(departmentsInDivision(departments, '')).toEqual([])
  })

  it('is always required', () => {
    expect(validateNewUser(user, [], departments).divisionId).toBe('division-required')
    expect(validateNewUser({ ...user, divisionId: '' }, [], departments).divisionId).toBe('division-required')
    expect(validateNewUser({ ...user, divisionId: 'Medical Division' }, [], departments).divisionId).toBeUndefined()
    expect(Object.values(validateNewUser({ ...user, departmentId: 'lab', divisionId: 'Clinical Division' }, [], departments)).filter(Boolean)).toEqual([])
  })

  it('refuses a department outside the chosen division', () => {
    expect(validateNewUser({ ...user, divisionId: 'Clinical Division' }, [], departments).departmentId).toBe('department-required')
    expect(validateNewUser({ ...user, departmentId: 'plain', divisionId: 'Medical Division' }, [], departments).departmentId).toBe('department-required')
  })
})

describe('the phone number of a staff member', () => {
  it('accepts only +9665 followed by exactly 8 digits (surrounding spaces ignored)', () => {
    expect(normalizePhone('+966512345678')).toBe('+966512345678')
    expect(normalizePhone(' +966512345678 ')).toBe('+966512345678')
  })

  it('refuses every other format instead of rewriting it', () => {
    for (const phone of ['', '0512345678', '05 1234 5678', '+966 51 234 5678', '0412345678', '051234567', '05123456789', '966512345678',
      '+9660512345678', '+966412345678', '+96651234567', '+9665123456789', '05-1234-5678', '05123456ab', '00966512345678']) {
      expect(normalizePhone(phone)).toBeNull()
    }
  })

  it('is required and must be valid', () => {
    const user = { name: 'Rana', email: 'rana@hawkim.demo', position: 'Analyst', departmentId: 'home', divisionId: 'Medical Division', permissions: [] }
    expect(validateNewUser({ ...user, phone: '  ' }, []).phone).toBe('phone-required')
    expect(validateNewUser({ ...user, phone: '12345' }, []).phone).toBe('phone-invalid')
    expect(validateNewUser({ ...user, phone: '0512345678' }, []).phone).toBe('phone-invalid')
    expect(validateNewUser({ ...user, phone: '+966512345678' }, []).phone).toBeUndefined()
  })
})

describe('the position of a new user', () => {
  const user = { name: 'Rana', email: 'rana@hawkim.demo', phone: '+966512345678', departmentId: 'home', divisionId: 'Medical Division', permissions: [] }

  it('is required', () => {
    expect(validateNewUser({ ...user, position: '' }, []).position).toBe('position-required')
    expect(validateNewUser({ ...user, position: '   ' }, []).position).toBe('position-required')
  })

  it('allows up to 100 characters, ignoring surrounding spaces', () => {
    expect(POSITION_MAX).toBe(100)
    expect(validateNewUser({ ...user, position: ` ${'a'.repeat(100)} ` }, []).position).toBeUndefined()
    expect(validateNewUser({ ...user, position: 'a'.repeat(101) }, []).position).toBe('position-too-long')
  })
})

describe('validateNewUser', () => {
  const active = [sara]
  const valid = { name: 'Rana', email: 'rana@hawkim.demo', phone: '+966512345678', position: 'Analyst', departmentId: 'finance-administration', divisionId: 'Medical Division', permissions: [] }

  it('requires a name, a valid email, a phone number, a division, a department and a position', () => {
    expect(validateNewUser({ name: '  ', email: 'rana@', phone: '', position: '', departmentId: '', permissions: [] }, active)).toEqual({
      name: 'name-required',
      email: 'email-invalid',
      phone: 'phone-required',
      divisionId: 'division-required',
      departmentId: 'department-required',
      position: 'position-required',
    })
  })

  it('refuses an email an active user already has, ignoring case', () => {
    const problems = validateNewUser({ ...valid, email: 'SARA@hawkim.demo' }, active)
    expect(problems.email).toBe('email-taken')
  })

  it('accepts a valid user with no permissions', () => {
    const problems = validateNewUser(valid, active)
    expect(Object.values(problems).filter(Boolean)).toEqual([])
  })
})

describe('editing a user', () => {
  const grouped = { id: 'grouped', divisionId: 'medical' }
  const plain = { id: 'plain' }
  const edited: User = { ...user('rana', ['author']), departmentId: 'grouped', phone: '+966512345678', position: 'Specialist' }

  it('starts the form from their details, with their department and its division', () => {
    expect(userFormValues(edited, [grouped, plain])).toEqual({
      name: 'rana', email: 'rana@hawkim.demo', phone: '+966512345678', position: 'Specialist', departmentId: 'grouped', divisionId: 'medical', permissions: ['author'],
    })
  })

  it('leaves the division to be chosen for a department without one', () => {
    expect(userFormValues({ ...edited, departmentId: 'plain' }, [grouped, plain]).divisionId).toBeUndefined()
  })

  it('leaves what older profiles lack empty, and a department no longer active to be chosen', () => {
    const values = userFormValues({ ...user('old', []), departmentId: 'removed' }, [grouped, plain])
    expect(values).toMatchObject({ phone: '', position: '', departmentId: '' })
    expect(values.divisionId).toBeUndefined()
  })

  it('accepts the user\'s own email, ignoring case, but not another user\'s', () => {
    const others = [sara]
    const values = userFormValues(edited, [grouped, plain])
    expect(validateNewUser(values, others, [grouped, plain])).toEqual(expect.objectContaining({ email: undefined, phone: undefined, departmentId: undefined }))
    expect(validateNewUser({ ...values, email: 'RANA@hawkim.demo' }, others, [grouped, plain]).email).toBeUndefined()
    expect(validateNewUser({ ...values, email: 'SARA@hawkim.demo' }, others, [grouped, plain]).email).toBe('email-taken')
  })
})

describe('what is saved to the database when editing', () => {
  const rana: User = { ...user('rana', ['author', 'reviewer']), departmentId: 'grouped', phone: '+966512345678', position: 'Specialist' }
  const values = userFormValues(rana, [{ id: 'grouped', divisionId: 'medical' }])

  it('only counts the email as lasting until reload', () => {
    expect(changesEmail(rana, values)).toBe(false)
    expect(changesEmail(rana, { ...values, email: ` ${rana.email} ` })).toBe(false)
    expect(changesEmail(rana, { ...values, name: 'New', phone: '+966598765432', position: 'New', departmentId: 'other', permissions: [] })).toBe(false)
    expect(changesEmail(rana, { ...values, email: 'new@example.test' })).toBe(true)
  })

  it('compares permissions in any order', () => {
    expect(changesPermissions(rana, ['reviewer', 'author'])).toBe(false)
    expect(changesPermissions(rana, ['author'])).toBe(true)
    expect(changesPermissions(rana, ['author', 'reviewer', 'approver'])).toBe(true)
  })
})

describe('Approver outside the Quality department', () => {
  const departments = [{ id: 'quality', isQuality: true }, { id: 'home' }]
  const person = { name: 'Rana', email: 'rana@example.test', phone: '+966512345678', position: 'P', divisionId: 'Medical Division' }

  it('is refused for a department that is not Quality', () => {
    expect(validateNewUser({ ...person, departmentId: 'home', permissions: ['approver'] }, [], departments).permissions).toBe('approver-outside-quality')
    expect(validateNewUser({ ...person, departmentId: 'home', permissions: ['author', 'approver'] }, [], departments).permissions).toBe('approver-outside-quality')
  })

  it('is allowed in Quality, and other permissions are allowed anywhere', () => {
    expect(validateNewUser({ ...person, departmentId: 'quality', permissions: ['approver'] }, [], departments).permissions).toBeUndefined()
    expect(validateNewUser({ ...person, departmentId: 'home', permissions: ['author', 'reviewer', 'admin'] }, [], departments).permissions).toBeUndefined()
  })

  it('waits for a department to be chosen', () => {
    const problems = validateNewUser({ ...person, departmentId: '', permissions: ['approver'] }, [], departments)
    expect(problems.permissions).toBeUndefined()
    expect(problems.departmentId).toBe('department-required')
  })
})

describe('an email with capitals', () => {
  const person = { name: 'Rana', phone: '+966512345678', position: 'P', divisionId: 'Medical Division', departmentId: 'home', permissions: [] }

  it('still counts as taken: the check ignores case', () => {
    const taken = user('sara', ['author'])
    expect(validateNewUser({ ...person, email: 'SARA@Hawkim.Demo' }, [taken], [{ id: 'home' }]).email).toBe('email-taken')
    expect(validateNewUser({ ...person, email: 'Other@Hawkim.Demo' }, [taken], [{ id: 'home' }]).email).toBeUndefined()
  })
})

describe('the Add / Edit Staff divisions', () => {
  it('lists every active division by name, those with no active department included', () => {
    const departments = [
      { divisionId: 'quality', divisionName: 'Quality' },
      { divisionId: 'medical', divisionName: 'Medical', removedAt: '2026-11-01T00:00:00Z' },
    ]
    expect(staffDivisionChoices([{ id: 'test', name: 'test' }, { id: 'quality', name: 'Quality' }, { id: 'medical', name: 'Medical' }], departments)).toEqual([
      { id: 'medical', name: 'Medical' },
      { id: 'quality', name: 'Quality' },
      { id: 'test', name: 'test' },
    ])
  })

  it('still offers a department\'s division that the divisions list doesn\'t have', () => {
    expect(staffDivisionChoices([], [{ divisionId: 'quality', divisionName: 'Quality' }])).toEqual([{ id: 'quality', name: 'Quality' }])
  })

  it('leaves the Submit dialogs\' list as it is: only divisions with departments', () => {
    expect(divisionOptions([{ divisionId: 'quality', divisionName: 'Quality' }])).toEqual(['quality'])
  })
})

