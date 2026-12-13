import { useRef, useState, type ReactNode } from 'react'
import { Link, useNavigate, useParams } from 'react-router-dom'
import { ArrowLeft, ArrowUpRight, CircleCheck, MessageSquareReply, ShieldCheck, Upload, UserPlus } from 'lucide-react'
import { DeleteSopDialog } from '../components/mySops/DeleteSopDialog'
import { Button } from '../components/ui/Button'
import { FormDialog } from '../components/ui/FormDialog'
import { Tooltip } from '../components/ui/Tooltip'
import { AddCoAuthorsDialog } from '../components/workflow/AddCoAuthorsDialog'
import { ComplianceCard } from '../components/workflow/ComplianceCard'
import { ComplianceGuideline } from '../components/workflow/ComplianceGuideline'
import { FileDialog } from '../components/workflow/FileDialog'
import { GuidelineUnavailableDialog } from '../components/workflow/GuidelineUnavailableDialog'
import { InternalReviewPanel } from '../components/workflow/InternalReviewPanel'
import { PeopleList } from '../components/workflow/PeopleList'
import { personWithRole } from '../components/workflow/people'
import { CommentList } from '../components/workflow/CommentList'
import { PreviewDialog } from '../components/workflow/PreviewDialog'
import { MetaLine } from '../components/ui/MetaLine'
import { ResponseDialog } from '../components/workflow/ResponseDialog'
import { ResubmitDialog } from '../components/workflow/ResubmitDialog'
import { ReviewTimelineTable } from '../components/workflow/ReviewTimelineTable'
import { SopDetailsCard } from '../components/workflow/SopDetailsCard'
import { StatusTracker } from '../components/workflow/StatusTracker'
import { SubmitDialog } from '../components/workflow/SubmitDialog'
import { SubmitForApprovalDialog } from '../components/workflow/SubmitForApprovalDialog'
import { VersionHistory } from '../components/workflow/VersionHistory'
import { sopVersionDownloadName } from '../lib/sopPresentation'
import { complianceEn } from '../content/compliance.en'
import { approvalEn } from '../content/approval.en'
import { internalReviewEn } from '../content/internalReview.en'
import { loadingEn } from '../content/loading.en'
import { mySopsEn } from '../content/mySops.en'
import { sopWorkflowEn } from '../content/workflow.en'
import type { InternalReviewerAssignment, SopVersion } from '../data/mock/types'
import { useDocumentTitle } from '../hooks/useDocumentTitle'
import { canReplaceSampleResult, checkRequired, checkStartFailure, ComplianceCheckRunningError, currentCheck, hasCurrentCheck, isCheckRunning, liveCheckRunning } from '../lib/compliance'
import { approvalButtonBlocker } from '../lib/approval'
import { guidelineGate, type GuidelineUnavailableState } from '../lib/guidelineGate'
import { canRespondToRequest } from '../lib/reviewRequestRows'
import { canAddReviewers, canSendNewVersion } from '../lib/internalReview'
import { reviewAllowsNewVersion } from '../lib/internalReviewStatus'
import { formatDate, formatReviewDate } from '../lib/format'
import { hasPermission } from '../lib/permissions'
import { sopPath } from '../lib/routes'
import { divisionLabel } from '../lib/userAdmin'
import {
  activeVersions,
  canResubmit,
  checkBlocker,
  deleteVersionBlocker,
  isAuthorOrCoAuthor,
  isLastVersion,
  nextVersion,
  responseRecipients,
} from '../lib/workflow'
import { fetchGuidelineAvailability } from '../services/compliance'
import { downloadFileAs, fileUrlOf } from '../services/files'
import { useDepartments } from '../state/departmentsContext'
import { useGuidelines } from '../state/guidelinesContext'
import { useCurrentUser } from '../state/sessionContext'
import { wasSentForApproval } from '../state/approvalSentStorage'
import { useSops } from '../state/sopsContext'
import { useUsers } from '../state/usersContext'
import type { MySopsLocationState } from './MySopsPage'
import { NotFoundPage } from './NotFoundPage'

type DialogName = 'submit' | 'addReviewers' | 'approval' | 'newVersion' | 'resubmit' | 'addCoAuthors' | 'response'

interface SectionProps {
  id: string
  title: string
  children: ReactNode
  className?: string
  /** Buttons shown next to the heading (below it on phones). */
  actions?: ReactNode
}

/** A titled card section of the workflow page. The heading can take focus (e.g. from the Returned note). */
function Section({ id, title, children, className = '', actions }: SectionProps) {
  return (
    <section aria-labelledby={id} className={`rounded-xl border border-beige bg-white p-5 sm:p-6 ${className}`}>
      <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
        <h2 id={id} tabIndex={-1} className="scroll-mt-24 rounded-sm text-lg">
          {title}
        </h2>
        {actions && <div className="flex flex-wrap gap-2">{actions}</div>}
      </div>
      {children}
    </section>
  )
}

/**
 * SOP workflow page ("/my-sops/:id"): the author's view of one SOP — workflow status,
 * authors, SOP history (versions), compliance overview, reviewers and the review timeline
 * (PBI 6, 8, 12, 22, 24). Only the SOP's author and co-authors can open it;
 * co-authors can upload versions and respond, delete the versions they uploaded and
 * run the compliance check when they uploaded the current version; only the main
 * author submits.
 */
export function SopWorkflowPage() {
  const content = sopWorkflowEn
  const { id } = useParams()
  const navigate = useNavigate()
  const store = useSops()
  const user = useCurrentUser()
  const { nameOf } = useUsers()
  const departments = useDepartments()
  const guidelines = useGuidelines()
  const sop = store.sops.find((item) => item.id === id)
  const allowed = !!sop && hasPermission(user, 'author') && isAuthorOrCoAuthor(sop, user.id)
  useDocumentTitle(allowed ? content.pageTitle.replace('{title}', sop.title) : undefined)

  const [dialog, setDialog] = useState<DialogName | null>(null)
  // Co-author waiting for the remove confirmation.
  const [removingId, setRemovingId] = useState<string | null>(null)
  // Version waiting for the delete confirmation, and the version being previewed.
  const [deleting, setDeleting] = useState<SopVersion | null>(null)
  const [previewing, setPreviewing] = useState<{ version: SopVersion; url: string } | null>(null)
  const [message, setMessage] = useState('')
  // Response: to one reviewer (their request), or to everyone (null).
  const [responseRequest, setResponseRequest] = useState<InternalReviewerAssignment | null>(null)
  const [actionError, setActionError] = useState('')
  // Check Compliance while the organization has no current guideline: why (the dialog), and while it is asked.
  const [unavailable, setUnavailable] = useState<GuidelineUnavailableState>(null)
  const [checkingGuideline, setCheckingGuideline] = useState(false)
  const triggerRef = useRef<HTMLElement | null>(null)
  const statusRef = useRef<HTMLDivElement>(null)

  if (!allowed) return <NotFoundPage embedded />

  const departmentName = departments.nameOf(sop.departmentId)
  const { dialogs, actions } = content
  const isMainAuthor = sop.authorId === user.id
  const authorName = nameOf(sop.authorId)

  function open(name: DialogName, trigger: HTMLElement) {
    triggerRef.current = trigger
    setMessage('')
    setDialog(name)
  }

  /** Focus goes back to the button that opened the dialog, or to the status message area if it's gone. */
  function returnFocus() {
    requestAnimationFrame(() => {
      const trigger = triggerRef.current
      if (trigger?.isConnected) trigger.focus()
      else statusRef.current?.focus()
    })
  }

  function closeDialog() {
    setDialog(null)
    returnFocus()
  }

  /** Closes the remove-co-author and delete-version confirmations and the preview. */
  function closeOverlay() {
    setRemovingId(null)
    setDeleting(null)
    setPreviewing(null)
    returnFocus()
  }

  function announce(text: string) {
    setMessage('')
    // Set a moment later so screen readers announce it even if the text repeats.
    window.setTimeout(() => setMessage(text), 50)
    // If the button that was used disappeared (the status changed), keep focus on the page.
    requestAnimationFrame(() => {
      if (!document.activeElement || document.activeElement === document.body) statusRef.current?.focus()
    })
  }

  const internal = !!sop.internalReviewRounds?.length
  // Upload: Draft or Returned, or during internal review once every reviewer has finished the current version.
  const canUpload = sop.status === 'draft' || sop.status === 'returned' || reviewAllowsNewVersion(sop)
  // Not while a compliance check of the SOP is running (the database refuses it too). The page reads the SOP again
  // while a check runs, so the button comes back when it finishes, without a reload.
  const uploadBlocked = liveCheckRunning(sop) ? content.history.uploadCheckRunning : undefined
  // Submit for review from Draft, or Resubmit a legacy SOP; internal reviews use Submit for review (add reviewers or a new version) afterwards.
  const canSubmit = sop.status === 'draft' || sop.status === 'returned' && !internal

  // Submit for review: Submit when Draft, Resubmit when Returned (main author only).
  // A current compliance check is needed only where the department's GVP guideline applies;
  // a resubmit also needs a version uploaded after the return.
  const needsCheck = checkRequired(sop, departments.departments)
  const checkRunning = isCheckRunning(sop)
  const checkDone = !needsCheck || hasCurrentCheck(sop, guidelines.current?.version)
  // A completed check of this version, but against an older GVP version: it must be rerun.
  const checkedOlder = currentCheck(sop)?.status === 'completed'
  const checkReason = checkDone
    ? undefined
    : checkRunning
      ? actions.checkWaiting
      : checkedOlder
        ? actions.checkCurrentNeeded.replace('{version}', guidelines.current?.version ?? '')
        : actions.checkNeeded
  const submitReason = sop.status === 'returned' && !canResubmit(sop) ? actions.resubmitHint : checkReason
  /**
   * Add Reviewers while the current version still needs its compliance check: unavailable, with the same tooltip as
   * the History section's blocked buttons. aria-disabled (not disabled) keeps it focusable and lets it receive the
   * hover; it has no click handler. The inline hint (#submit-hint) still gives the specific reason.
   */
  const checkFirstButton = (label: string) => (
    <Tooltip openOnTap text={actions.checkBeforeReviewers}>
      {(tooltipId) => (
        <Button size="sm" aria-disabled aria-describedby={`submit-hint ${tooltipId}`}>{label}</Button>
      )}
    </Tooltip>
  )
  // Legacy review plans keep their existing handoff. Parallel reviews await this main-Author action.
  // Submit for review during internal review: the current version to more reviewers, or a new version (once checked) to the reviewers chosen.
  const addReviewers = isMainAuthor && canAddReviewers(sop)
  // Only the main author manages co-authors, and not once the SOP is published.
  const canManageCoAuthors = isMainAuthor && sop.status !== 'published'
  const sendVersion = isMainAuthor && internal && canSendNewVersion(sop)
  const requestReason = sendVersion ? checkReason : undefined
  // Submit for approval stays visible (Draft, In Review, and Returned after an approver return). It is
  // available once one reviewer completed the current version; this browser also remembers a version
  // it sent (approval isn't in the database yet, so a reload would otherwise forget it).
  const showApproval = isMainAuthor && (sop.status === 'draft' || internal) && sop.status !== 'approved' && sop.status !== 'published'
  const approvalBlocker = showApproval ? approvalButtonBlocker(sop, wasSentForApproval(sop.id, sop.version)) : undefined
  // Response: to everyone who commented in the latest round; not once published.
  const recipients = sop.status === 'published' ? [] : responseRecipients(sop)
  // Comments (PBI 33): reply to everyone from the section header, or to one reviewer from their comments.
  const canReply = sop.status !== 'published'
  const replyAnchors = new Map<string, InternalReviewerAssignment>()
  if (canReply) {
    for (const request of (sop.internalReviewRounds ?? []).flatMap((round) => round.assignments)) {
      if (!canRespondToRequest(sop, request)) continue
      // One Reply button per request: on its decision comment, or its latest comment written while reviewing.
      const anchor = sop.comments.find((comment) => comment.id === request.commentId)
        ?? sop.comments.filter((comment) => comment.role === 'reviewer' && comment.reviewAssignmentId === request.id).sort((a, b) => a.createdAt.localeCompare(b.createdAt)).at(-1)
      if (anchor) replyAnchors.set(anchor.id, request)
    }
  }

  // Compliance check: only where the GVP guideline applies; hidden once Approved or Published; disabled
  // In Review and In Approval (that reason wins); otherwise the main author, or a co-author who uploaded the current version.
  const showCheck = needsCheck && sop.status !== 'approved' && sop.status !== 'published'
  const checkBlock = checkBlocker(sop, user.id)
  const checkBlockedReason =
    checkBlock === 'status'
      ? content.history.checkBlocked.status[sop.status as keyof typeof content.history.checkBlocked.status]
      : checkBlock && content.history.checkBlocked['not-uploader'].replace('{name}', authorName)
  // One completed check per version and GVP version: a failed check or a newer GVP version can be run again.
  // A sample result can be checked again: the database allows it while the compliance service is online.
  const checkCompleted = hasCurrentCheck(sop, guidelines.current?.version) && !canReplaceSampleResult(sop)
  const checkUnavailableReason = checkBlockedReason || (checkCompleted ? content.history.checkCompleted : undefined)

  // Delete version: Draft or Returned, main author (any version) or its uploader; the last version deletes the SOP.
  const { deleteBlocked } = content.history
  const historySop = sop
  function deleteReason(version: SopVersion): string | undefined {
    const blocker = deleteVersionBlocker(historySop, user.id, version.version)
    if (!blocker) return undefined
    // 'status': the SOP is In Review, In Approval, Approved or Published.
    if (blocker === 'status') return deleteBlocked.status[historySop.status as keyof typeof deleteBlocked.status]
    return deleteBlocked[blocker].replace('{name}', authorName)
  }
  // The last version deletes the whole SOP (DeleteSopDialog); a check running on the version is stopped by the delete.
  const deletingLast = !!deleting && isLastVersion(sop, deleting.version)
  const deletingChecked = !!deleting && liveCheckRunning(sop, deleting.version)
  // When the current version is deleted, the newest remaining one becomes current.
  const previousVersion = deleting
    ? activeVersions(sop)
        .filter((item) => item.version !== deleting.version)
        .reduce<SopVersion | undefined>((a, b) => (!a || Number(b.version) > Number(a.version) ? b : a), undefined)
    : undefined

  const sopId = sop.id
  async function runCheck() {
    setMessage('')
    if (!guidelines.current) {
      // The organization has no current guideline (as loaded): ask the database why, and start no check unless one
      // has been published since (lib/guidelineGate.ts).
      triggerRef.current = document.activeElement as HTMLElement | null
      setCheckingGuideline(true)
      const state = await guidelineGate(false, fetchGuidelineAvailability, guidelines.refresh)
      setCheckingGuideline(false)
      if (state) {
        setUnavailable(state)
        return
      }
    }
    store.runCheck(sopId).then(
      () => announce(content.messages.checkStarted),
      (error: unknown) => announce(content.messages[checkStartFailure(error)]),
    )
  }


  return (
    <>
      <Link
        to={content.back.href}
        className="inline-flex items-center gap-1.5 rounded-sm text-sm font-medium text-text-gray transition-colors hover:text-maroon"
      >
        <ArrowLeft aria-hidden="true" className="size-4" strokeWidth={1.75} />
        {content.back.label}
      </Link>

      {/* Header (no status badge: the Workflow status steps show the status) */}
      <div className="mt-5">
        <h1 className="mt-1 text-2xl leading-tight break-words tracking-tight sm:text-3xl">{sop.title}</h1>
        {/* The description is in SOP Details, under Workflow status. */}
        <div className="mt-3 flex flex-wrap items-center gap-x-3 gap-y-2 text-sm text-text-gray">
          <span>{content.versionTemplate.replace('{version}', sop.version)}</span>
          <span aria-hidden="true">·</span>
          <span>
            <span className="sr-only">{content.departmentLabel}: </span>
            {departmentName}
          </span>
          <span aria-hidden="true">·</span>
          <span>
            {content.lastUpdatedTemplate.split('{date}')[0]}
            <time dateTime={sop.lastUpdated}>{formatDate(sop.lastUpdated)}</time>
            {content.lastUpdatedTemplate.split('{date}')[1]}
          </span>
        </div>
      </div>

      {/* Success message after an action (live region stays mounted) */}
      <div role="status" ref={statusRef} tabIndex={-1} className="rounded-lg focus:outline-none">
        {message && (
          <p className="mt-6 flex items-center gap-2.5 rounded-lg border border-status-approved-fg/20 bg-status-approved-bg px-4 py-3 text-sm font-medium text-status-approved-fg">
            <CircleCheck aria-hidden="true" className="size-4 shrink-0" strokeWidth={2} />
            {message}
          </p>
        )}
      </div>

      {/* 1. Workflow status */}
      <Section id="tracker-title" title={content.tracker.label} className="mt-6">
        {/* Only the steps: who returned it and why, and who's next, are in the Review timeline and the Reviewers box. */}
        <StatusTracker sop={sop} content={content.tracker} stepsOnly statusColours />
      </Section>

      {/* SOP Details: Title and Description (editable by the main author until published), Division, Department, Date Added */}
      <SopDetailsCard
        sop={sop}
        divisionName={divisionLabel(departments.getDepartment(sop.departmentId))}
        departmentName={departmentName}
        onSave={isMainAuthor && sop.status !== 'published' ? (details) => store.updateDetails(sop.id, details) : undefined}
        onSaved={() => announce(content.details.saved)}
      />

      {/* 2. Authors */}
      <Section
        id="authors-title"
        title={content.people.authorsTitle}
        className="mt-6"
        actions={
          canManageCoAuthors && (
            <Button size="sm" onClick={(event) => open('addCoAuthors', event.currentTarget)}>
              <UserPlus aria-hidden="true" className="size-4" strokeWidth={2} />
              {content.people.addAuthor}
            </Button>
          )
        }
      >
        <PeopleList
          authorsOnly
          sop={sop}
          content={content.people}
          userId={user.id}
          canManageCoAuthors={canManageCoAuthors}
          onRemoveCoAuthor={(coAuthorId, trigger) => {
            triggerRef.current = trigger
            setMessage('')
            setActionError('')
            setRemovingId(coAuthorId)
          }}
        />
      </Section>

      {/* 3. SOP history */}
      <Section
        id="history-title"
        title={content.history.title}
        className="mt-6"
        actions={
          <>
            {canUpload && (uploadBlocked ? (
              // Not allowed now: stays focusable (aria-disabled) so the tooltip's reason can be read.
              <Tooltip text={uploadBlocked} openOnTap>
                {(tooltipId) => (
                  <Button size="sm" grayWhenDisabled aria-disabled aria-describedby={tooltipId}>
                    <Upload aria-hidden="true" className="size-4" strokeWidth={2} />
                    {content.history.upload}
                  </Button>
                )}
              </Tooltip>
            ) : (
              <Button size="sm" onClick={(event) => open('newVersion', event.currentTarget)}>
                <Upload aria-hidden="true" className="size-4" strokeWidth={2} />
                {content.history.upload}
              </Button>
            ))}
            {!showCheck ? null : checkUnavailableReason ? (
              // Not allowed now: stays focusable (aria-disabled) so the tooltip's reason can be read.
              <Tooltip text={checkUnavailableReason} openOnTap={!checkBlockedReason}>
                {(tooltipId) => (
                  <Button size="sm" grayWhenDisabled aria-disabled aria-describedby={tooltipId}>
                    <ShieldCheck aria-hidden="true" className="size-4" strokeWidth={2} />
                    {content.history.check}
                  </Button>
                )}
              </Tooltip>
            ) : (
              <Button
                size="sm"
                grayWhenDisabled
                disabled={checkRunning || checkingGuideline}
                aria-describedby={checkRunning ? 'check-hint' : undefined}
                onClick={() => void runCheck()}
              >
                <ShieldCheck aria-hidden="true" className="size-4" strokeWidth={2} />
                {content.history.check}
              </Button>
            )}
            {sop.status === 'published' && (
              <Button size="sm" to={sopPath(sop.id)}>
                {content.file.viewInDirectory}
                <ArrowUpRight aria-hidden="true" className="size-4" strokeWidth={2} />
              </Button>
            )}
          </>
        }
      >
        {checkRunning && (
          <p id="check-hint" className="mb-4 text-sm text-text-gray">
            {actions.checkWaiting}
          </p>
        )}
        <VersionHistory
          sop={sop}
          content={content}
          userId={user.id}
          deleteReason={deleteReason}
          onPreview={(version, trigger) => {
            triggerRef.current = trigger
            setMessage('')
            fileUrlOf(version).then(
              (url) => (url ? setPreviewing({ version, url }) : announce(content.messages.fileFailed)),
              () => announce(content.messages.fileFailed),
            )
          }}
          onDownload={(version, fileName) => {
            setMessage('')
            downloadFileAs(version, fileName).catch(() => announce(content.messages.fileFailed))
          }}
          onDelete={(version, trigger) => {
            triggerRef.current = trigger
            setMessage('')
            setActionError('')
            setDeleting(version)
          }}
        />
      </Section>

      {/* 4. Compliance overview: the GVP version checks use, then the results (or that the current version hasn't been
          checked yet), each in the same bordered box. This page is only for the SOP's author and co-authors, so only they
          see the GVP version here. */}
      {needsCheck && <Section id="compliance-title" title={complianceEn.card.title} className="mt-6">
        <ComplianceGuideline sopId={sop.id} />
        <div className="mt-4">
          <ComplianceCard sop={sop} content={complianceEn} />
        </div>
      </Section>}

      {/* Review actions stay with the reviewers, including before the first request. */}
      <InternalReviewPanel
        sop={sop}
        canRemove={isMainAuthor}
        table
        showEmpty
        title={internalReviewEn.panel.authorPageTitle}
        actions={
          ((isMainAuthor && canSubmit) || addReviewers || sendVersion || showApproval) && (
            <>
              {isMainAuthor && canSubmit && (submitReason && submitReason === checkReason ? (
                checkFirstButton(sop.status === 'returned' ? actions.resubmit : actions.submit)
              ) : (
                <Button
                  size="sm"
                  disabled={!!submitReason}
                  aria-describedby={submitReason ? 'submit-hint' : undefined}
                  onClick={(event) => open(sop.status === 'returned' ? 'resubmit' : 'submit', event.currentTarget)}
                >
                  {sop.status === 'returned' ? actions.resubmit : actions.submit}
                </Button>
              ))}
              {(addReviewers || sendVersion) && (requestReason ? (
                checkFirstButton(actions.submit)
              ) : (
                <Button size="sm" onClick={(event) => open(sendVersion ? 'submit' : 'addReviewers', event.currentTarget)}>{actions.submit}</Button>
              ))}
              {showApproval && (!approvalBlocker ? (
                <Button size="sm" grayWhenDisabled onClick={(event) => open('approval', event.currentTarget)}>{approvalEn.action}</Button>
              ) : (
                // Not available: grey and aria-disabled, so it stays focusable; the tooltip gives the one reason
                // (on hover, keyboard focus or a tap) and is read with the button.
                <Tooltip openOnTap wide text={approvalEn.blockers[approvalBlocker]}>
                  {(tooltipId) => (
                    <Button size="sm" grayWhenDisabled aria-disabled aria-describedby={tooltipId}>{approvalEn.action}</Button>
                  )}
                </Tooltip>
              ))}
            </>
          )
        }
      >
        {isMainAuthor && (canSubmit && submitReason || requestReason) && (
          <p id="submit-hint" className="mb-4 text-sm text-text-gray">
            {canSubmit ? submitReason : requestReason}
          </p>
        )}
        {canUpload && !isMainAuthor && (
          <p className="mb-4 text-sm text-text-gray">{actions.authorOnly.replace('{name}', authorName)}</p>
        )}
      </InternalReviewPanel>

      {/* Comments the author and co-authors may read, by version (PBI 33). */}
      <Section id="comments-title" title={content.comments.title} className="mt-6"
        actions={canReply && recipients.length > 0 && (
          <Button size="sm" variant="secondary" onClick={(event) => { setResponseRequest(null); open('response', event.currentTarget) }}>
            <MessageSquareReply aria-hidden="true" className="size-4" strokeWidth={2} />
            {content.comments.replyAll}
          </Button>
        )}>
        <CommentList sop={sop} content={content} actionFor={(comment) => {
          const request = replyAnchors.get(comment.id)
          return request && {
            label: content.comments.reply,
            ariaLabel: content.comments.replyTo.replace('{name}', nameOf(request.userId)),
            onClick: (trigger) => { setResponseRequest(request); open('response', trigger) },
          }
        }} />
      </Section>

      {/* The timeline contains historical events only. */}
      <Section id="timeline-title" title={content.timeline.title} className="mt-6">
        <ReviewTimelineTable sop={sop} content={content} releaseScoped reasonPreview />
      </Section>


      {/* Dialogs */}
      {dialog === 'approval' && (
        <SubmitForApprovalDialog sop={sop} onClose={closeDialog}
          onSubmit={(options) => {
            store.submitForApproval(sop.id, options)
            announce(approvalEn.submitted)
          }} />
      )}
      {dialog === 'submit' && (
        <SubmitDialog
          mode={sendVersion ? 'version' : 'submit'}
          sop={sop}
          content={dialogs}
          onClose={closeDialog}
          onSubmit={async (options) => {
            await store.submitForReview(sop.id, options)
            announce(content.messages.submitted)
          }}
        />
      )}
      {dialog === 'addReviewers' && (
        <SubmitDialog
          mode="add"
          sop={sop}
          content={dialogs}
          onClose={closeDialog}
          onSubmit={async (options) => {
            await store.addInternalReviewers(sop.id, options)
            announce(content.messages.submitted)
          }}
        />
      )}
      {dialog === 'resubmit' && (
        <ResubmitDialog
          sop={sop}
          content={dialogs}
          onClose={closeDialog}
          onSubmit={(options) => {
            store.resubmit(sop.id, options)
            announce(content.messages.resubmitted)
          }}
        />
      )}
      <GuidelineUnavailableDialog
        state={unavailable}
        sopId={sop.id}
        onClose={() => {
          setUnavailable(null)
          returnFocus()
        }}
      />
      {dialog === 'newVersion' && (
        <FileDialog
          content={dialogs}
          title={dialogs.newVersion.title}
          description={dialogs.newVersion.description.replace('{version}', nextVersion(sop))}
          confirmLabel={dialogs.newVersion.confirm}
          onClose={closeDialog}
          failureMessage={(error) => (error instanceof ComplianceCheckRunningError ? content.history.uploadCheckRunning : undefined)}
          onSubmit={async (file) => {
            const version = nextVersion(sop)
            await store.uploadVersion(sop.id, file)
            announce(content.messages.newVersion.replace('{version}', version))
          }}
        />
      )}
      {dialog === 'response' && (
        <ResponseDialog
          content={dialogs}
          recipients={(responseRequest ? [responseRequest.userId] : recipients).map((recipient) => personWithRole(sop, recipient, content.roles, nameOf)).join(', ')}
          onClose={closeDialog}
          onSubmit={async (text) => {
            await store.addResponse(sop.id, text, responseRequest?.id)
            announce(content.messages.responseSent)
          }}
        />
      )}
      {dialog === 'addCoAuthors' && (
        <AddCoAuthorsDialog
          sop={sop}
          content={dialogs}
          onClose={closeDialog}
          onSubmit={async (userIds) => {
            await store.addCoAuthors(sop.id, userIds)
            announce(content.messages.coAuthorsAdded)
          }}
        />
      )}
      <FormDialog
        open={removingId !== null}
        title={dialogs.removeCoAuthor.title}
        description={dialogs.removeCoAuthor.description.replace('{name}', nameOf(removingId ?? undefined))}
        cancelLabel={dialogs.removeCoAuthor.keep}
        confirmLabel={dialogs.removeCoAuthor.confirm}
        onClose={closeOverlay}
        onConfirm={async () => {
          if (!removingId) return
          const name = nameOf(removingId)
          try { await store.removeCoAuthor(sop.id, removingId) }
          catch {
            setActionError(content.messages.coAuthorRemoveFailed.replace('{name}', name))
            return false
          }
          closeOverlay()
          announce(content.messages.coAuthorRemoved.replace('{name}', name))
        }}
      >
        {actionError && <p role="alert" className="text-sm text-status-rejected-fg">{actionError}</p>}
      </FormDialog>
      {deleting && deletingLast && (
        // The last version is deleted with the SOP, as from My SOPs: the same dialog, justification and rules.
        <DeleteSopDialog
          title={sop.title}
          content={mySopsEn.deleteSop}
          lastVersion={deleting.version}
          inReview={sop.status === 'in-review'}
          checkRunning={liveCheckRunning(sop)}
          onConfirm={async (reason) => {
            await store.deleteSop(sop.id, reason)
            const state: MySopsLocationState = { deletedTitle: sop.title }
            navigate(content.back.href, { state })
          }}
          onClose={closeOverlay}
        />
      )}
      <FormDialog
        open={deleting !== null && !deletingLast}
        title={dialogs.deleteVersion.title.replace('{version}', deleting?.version ?? '')}
        wrapTitle
        // One bullet per reason: a check running on this version (stopped by the delete) first, then what is removed,
        // ending with "This can't be undone." (a single line when no check is running).
        descriptionItems={[
          ...(deletingChecked ? [dialogs.deleteVersion.checkRunning] : []),
          [
            dialogs.deleteVersion.description.replaceAll('{version}', deleting?.version ?? ''),
            ...(deleting?.version === sop.version && previousVersion
              ? [dialogs.deleteVersion.currentNote.replace('{previous}', previousVersion.version)]
              : []),
            dialogs.deleteVersion.permanent,
          ].join(' '),
        ]}
        cancelLabel={dialogs.deleteVersion.keep}
        confirmLabel={dialogs.deleteVersion.confirm}
        // The same red Delete as the SOP delete dialogs.
        confirmVariant="danger"
        onClose={closeOverlay}
        onConfirm={async () => {
          if (!deleting) return
          const version = deleting.version
          try { await store.deleteVersion(sop.id, version) }
          catch {
            setActionError(content.messages.deleteFailed.replace('{version}', version))
            return false
          }
          closeOverlay()
          announce(content.messages.versionDeleted.replace('{version}', version))
        }}
      >
        {actionError && <p role="alert" className="text-sm text-status-rejected-fg">{actionError}</p>}
      </FormDialog>
      {previewing && (
        <PreviewDialog
          title={content.history.previewTitle.replace('{title}', sop.title).replace('{version}', previewing.version.version)}
          // "<file name> · Added on <date> · by <name>": the file's original name, the day in Riyadh the version was added, and who added it.
          meta={<MetaLine template={previewing.version.uploadedById ? content.history.previewMeta : content.history.previewMetaNoUploader} values={{
            file: previewing.version.fileName,
            date: <time dateTime={previewing.version.uploadedAt}>{formatReviewDate(previewing.version.uploadedAt)}</time>,
            name: previewing.version.uploadedById ? nameOf(previewing.version.uploadedById) : '',
          }} />}
          url={previewing.url}
          viewerTitle={(previewing.version.fileType === 'docx' ? content.history.docxViewerTitle : content.history.viewerTitle)
            .replace('{title}', sop.title)
            .replace('{version}', previewing.version.version)}
          closeLabel={content.history.close}
          fallback={content.history.fallback}
          {...(previewing.version.fileType === 'docx'
            ? { docx: { fileKey: `${sop.id}\n${previewing.version.version}\n${previewing.version.storagePath ?? previewing.url}`, text: { loading: loadingEn.label, failed: content.messages.fileFailed } } }
            : {})}
          // The previewed version's file, "<title>_v<that version>.<ext>" (the browser's own PDF toolbar is hidden).
          download={{
            label: content.history.downloadLabel.replace('{version}', previewing.version.version),
            onDownload: () => {
              const version = previewing.version
              downloadFileAs(version, sopVersionDownloadName(sop, version)).catch(() => announce(content.messages.fileFailed))
            },
          }}
          onClose={closeOverlay}
        />
      )}
    </>
  )
}
