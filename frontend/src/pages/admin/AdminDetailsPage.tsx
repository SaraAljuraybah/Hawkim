import { useRef, useState } from 'react'
import { flushSync } from 'react-dom'
import { Link, useLocation, useNavigate, useParams } from 'react-router-dom'
import { ArrowLeft, CircleAlert, CircleCheck, Info, LoaderCircle, Pencil } from 'lucide-react'
import { AdminRoleBadge } from '../../components/admin/AdminRoleBadge'
import { DeleteAdminButton } from '../../components/admin/DeleteAdminButton'
import { DetailRow, DetailsCard, DetailsHeader, EmailDetail } from '../../components/admin/DetailsCard'
import { ReactivateAdminButton } from '../../components/admin/ReactivateAdminButton'
import { RefusedBox } from '../../components/admin/RefusedBox'
import { Button } from '../../components/ui/Button'
import { adminsEn } from '../../content/admins.en'
import type { User } from '../../data/mock/types'
import { useDocumentTitle } from '../../hooks/useDocumentTitle'
import { useSuperAdmin, type SuperAdminState } from '../../hooks/useSuperAdmin'
import { adminRole, canDeleteAdmin, canEditAdmin, canReactivateAdmin } from '../../lib/adminAccess'
import { ADMIN_ADMINS_PATH, ADMIN_DEACTIVATED_ADMINS_PATH, adminAdminEditPath } from '../../lib/routes'
import { isSystemAdmin } from '../../lib/userAdmin'
import { useCurrentUser } from '../../state/sessionContext'
import { useUsers } from '../../state/usersContext'
import { NotFoundPage } from '../NotFoundPage'
import type { AdminAdminsLocationState } from './AdminAdminsPage'

/**
 * Set by Add Admin, to say the Admin was added and whether their invitation went out; and by Edit Admin, when the
 * viewer may not edit Admins (`notAllowed`: why).
 */
export interface AdminDetailsLocationState {
  added?: boolean
  invitationFailed?: boolean
  notAllowed?: string
}

/**
 * An administrator's page ("/admin/admins/:id"): name, email, phone and permission, with the actions the
 * signed-in administrator may take. The Super Admin sees Edit and Delete on a regular Admin (Make Super
 * Admin is on Edit Admin); a regular Admin sees Edit on regular Admins and only the details of the Super Admin.
 * The permission badge is shown once, in the Details card.
 * A deleted Admin (the Deactivated Admins tab's Preview) has only Reactivate Admin, for the Super Admin, and
 * Back goes to that tab. Staff and unknown accounts show Not Found.
 */
export function AdminDetailsPage() {
  const { id } = useParams()
  // Another administrator starts fresh (no messages).
  return <AdminDetails key={id} id={id} />
}

function AdminDetails({ id }: { id: string | undefined }) {
  // Every profile: a deleted Admin's page is shown too (Reactivate Admin).
  const { status, users } = useUsers()
  const superAdmin = useSuperAdmin()
  const admin = users.find((user) => user.id === id && isSystemAdmin(user))
  useDocumentTitle(admin ? adminsEn.pageTitle.replace('{page}', admin.name) : undefined)

  if (status === 'loading' || superAdmin.status === 'loading') {
    return (
      <p role="status" className="flex items-center gap-2 text-sm font-medium text-text-gray">
        <LoaderCircle aria-hidden="true" className="size-4 motion-safe:animate-spin" strokeWidth={1.75} />
        {adminsEn.list.loading}
      </p>
    )
  }
  if (!admin) return <NotFoundPage embedded />

  return (
    <>
      <Link
        to={admin.deletedAt ? ADMIN_DEACTIVATED_ADMINS_PATH : adminsEn.details.back.href}
        className="inline-flex items-center gap-1.5 rounded-sm text-sm font-medium text-text-gray transition-colors hover:text-maroon"
      >
        <ArrowLeft aria-hidden="true" className="size-4" strokeWidth={1.75} />
        {adminsEn.details.back.label}
      </Link>
      <AdminPanels admin={admin} superAdmin={superAdmin} />
    </>
  )
}

function AdminPanels({ admin, superAdmin }: { admin: User; superAdmin: SuperAdminState }) {
  const text = adminsEn.details
  const viewer = useCurrentUser()
  const navigate = useNavigate()
  const location = useLocation()
  const arrived = location.state as AdminDetailsLocationState | null

  const [added, setAdded] = useState(() => !!arrived?.added)
  const [invitationFailed] = useState(() => !!arrived?.invitationFailed)
  const [notAllowed, setNotAllowed] = useState(() => arrived?.notAllowed ?? '')
  const [refused, setRefused] = useState<{ title: string; reasons: string[] }>()
  const [reactivatedNotice, setReactivatedNotice] = useState('')
  const noticeRef = useRef<HTMLDivElement>(null)
  const reactivatedRef = useRef<HTMLDivElement>(null)
  const refusedRef = useRef<HTMLDivElement>(null)

  const superAdminId = superAdmin.status === 'ready' ? superAdmin.superAdminId : null
  // Until the Super Admin is known, only viewing is offered (the server decides in any case).
  const known = superAdmin.status === 'ready'
  const role = adminRole(admin.id, superAdminId)
  const isSelf = admin.id === viewer.id
  const deleted = !!admin.deletedAt
  // A deleted Admin can only be reactivated (by the Super Admin); an active one edited and deleted as before.
  const mayEdit = known && !deleted && canEditAdmin(viewer.id, admin.id, superAdminId)
  const mayDelete = known && !deleted && canDeleteAdmin(viewer.id, admin.id, superAdminId)
  const mayReactivate = known && deleted && canReactivateAdmin(viewer.id, superAdminId)

  function refuse(title: string, reasons: string[]) {
    setAdded(false)
    setNotAllowed('')
    setReactivatedNotice('')
    flushSync(() => setRefused({ title, reasons }))
    refusedRef.current?.focus()
    // The role may have moved elsewhere: show who holds it now.
    superAdmin.reload()
  }

  function wasDeleted(message: string) {
    const state: AdminAdminsLocationState = { notice: message }
    navigate(ADMIN_ADMINS_PATH, { state })
  }

  // They stay on this page, now an active Admin's (as Reactivate Staff on a staff member's page).
  function reactivatedHere(message: string) {
    setAdded(false)
    setNotAllowed('')
    setRefused(undefined)
    flushSync(() => setReactivatedNotice(message))
    reactivatedRef.current?.focus()
  }

  const email = admin.email.trim()

  const explanation = role === 'superAdmin' ? (isSelf ? text.ownSuperAdmin : text.superAdminReadOnly) : ''

  return (
    <>
      {/* Header, with the actions at the top right */}
      <DetailsHeader
        user={admin}
        actions={
          mayEdit || mayDelete || mayReactivate ? (
            <>
              {mayEdit && (
                <Button to={adminAdminEditPath(admin.id)}>
                  <Pencil aria-hidden="true" className="size-4" strokeWidth={1.75} />
                  {text.edit}
                </Button>
              )}
              {mayDelete && <DeleteAdminButton admin={admin} onDeleted={wasDeleted} onFailed={refuse} labeled />}
              {mayReactivate && <ReactivateAdminButton admin={admin} onReactivated={reactivatedHere} onRefused={refuse} labeled />}
            </>
          ) : undefined
        }
      />

      {refused && <RefusedBox ref={refusedRef} title={refused.title} messages={refused.reasons} />}

      <div role="status" ref={reactivatedRef} tabIndex={-1} className="rounded-lg focus:outline-none">
        {reactivatedNotice && (
          <p className="mt-6 flex items-center gap-2 rounded-lg border border-status-approved-fg/25 bg-status-approved-bg px-4 py-3 text-sm font-medium text-status-approved-fg">
            <CircleCheck aria-hidden="true" className="size-4 shrink-0" strokeWidth={2} />
            {reactivatedNotice}
          </p>
        )}
      </div>

      <div role="status" ref={noticeRef} tabIndex={-1} className="rounded-lg focus:outline-none">
        {notAllowed && (
          <p className="mt-6 flex items-center gap-2 rounded-lg border border-status-pending-fg/25 bg-status-pending-bg px-4 py-3 text-sm font-medium text-status-pending-fg">
            <CircleAlert aria-hidden="true" className="size-4 shrink-0" strokeWidth={2} />
            {notAllowed}
          </p>
        )}
        {added && invitationFailed && (
          <p className="mt-6 flex items-center gap-2 rounded-lg border border-status-pending-fg/25 bg-status-pending-bg px-4 py-3 text-sm font-medium text-status-pending-fg">
            <CircleAlert aria-hidden="true" className="size-4 shrink-0" strokeWidth={2} />
            {text.addedInvitationFailed}
          </p>
        )}
        {added && !invitationFailed && (
          <p className="mt-6 flex items-center gap-2 rounded-lg border border-status-approved-fg/25 bg-status-approved-bg px-4 py-3 text-sm font-medium text-status-approved-fg">
            <CircleCheck aria-hidden="true" className="size-4 shrink-0" strokeWidth={2} />
            {text.added}
          </p>
        )}
      </div>

      {/* The same Details card as a staff member's page; same order as Edit Admin */}
      <DetailsCard
        id="admin-details-title"
        title={text.title}
        footer={
          explanation && (
            <p className="mt-5 flex items-start gap-2 border-t border-beige pt-4 text-sm text-text-gray">
              <Info aria-hidden="true" className="mt-0.5 size-4 shrink-0 text-maroon" strokeWidth={1.75} />
              {explanation}
            </p>
          )
        }
      >
        <DetailRow label={text.name}>{admin.name.trim() || text.notSet}</DetailRow>
        <DetailRow label={text.email}>
          {email ? (
            <EmailDetail email={email} copyLabel={text.copyEmail.replace('{name}', admin.name)} copiedText={text.copied} failedText={text.copyFailed} />
          ) : (
            text.notSet
          )}
        </DetailRow>
        <DetailRow label={text.phone}>{admin.phone?.trim() || text.notSet}</DetailRow>
        <DetailRow label={text.role}>
          <AdminRoleBadge role={role} tone="gold" />
        </DetailRow>
      </DetailsCard>
    </>
  )
}
