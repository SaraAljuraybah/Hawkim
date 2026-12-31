import { useEffect, useId, useRef, useState, type FormEvent, type ReactNode } from 'react'
import { flushSync } from 'react-dom'
import { CircleCheck, ExternalLink, Info, LoaderCircle, Pencil } from 'lucide-react'
import { EmailDetail } from '../../components/admin/DetailsCard'
import { RefusedBox } from '../../components/admin/RefusedBox'
import { Button } from '../../components/ui/Button'
import { ConfirmDialog } from '../../components/ui/ConfirmDialog'
import { RadioGroup } from '../../components/ui/RadioGroup'
import { TextAreaField } from '../../components/ui/TextAreaField'
import { TextField } from '../../components/ui/TextField'
import { UnsavedChangesGuard } from '../../components/ui/UnsavedChangesGuard'
import { organizationProfileEn as content } from '../../content/organizationProfile.en'
import type { OrganizationProfileField } from '../../content/types'
import { useDocumentTitle } from '../../hooks/useDocumentTitle'
import { NATIONAL_ADDRESS_FIELDS, ORGANIZATION_LOCATIONS, type OrganizationLocation } from '../../lib/organizationDetails'
import { useSuperAdmin } from '../../hooks/useSuperAdmin'
import {
  fetchOrganizationProfile,
  LOCATION_VALUES,
  ORGANIZATION_PROFILE_FIELDS,
  ORGANIZATION_PROFILE_MAX,
  OrganizationProfileError,
  organizationProfileProblems,
  saveOrganizationProfile,
  showsPreviousAddress,
  type OrganizationProfile,
  type OrganizationProfileErrorKey,
  type OrganizationProfileProblem,
} from '../../services/organizationProfile'
import { useCurrentUser } from '../../state/sessionContext'

type Load = { status: 'loading' } | { status: 'error' } | { status: 'ready'; profile: OrganizationProfile }

/**
 * Organization Profile ("/admin/organization-profile"): the organization's name, email, description, location
 * (its National Address: building number, street name, district, city, postal code; or a Google Maps link) and
 * website, from the database (nothing is invented or filled in). Every Admin sees them; the Super Admin also gets
 * Edit, which turns the card into a form with the same values and Save Changes / Cancel. The form's location is a
 * choice of two radio buttons, opening on the saved one (savedLocation); only the chosen one's fields show, and they
 * are required, as are all values but the website (the email, the two numbers and the https:// links checked).
 * What was typed for the other choice stays while editing but is not saved: the database clears it.
 * An organization whose address was saved as one text before the National address shows it read-only as the
 * Previous Address, until the National Address is saved; the form opens on the National Address. It is never changed.
 * Saving sends the values to the database, each to its own column, then shows what was stored; a refused save
 * keeps what was typed and says why. Leaving with unsaved changes asks first.
 */
export function OrganizationProfilePage() {
  useDocumentTitle(content.pageTitle)
  const viewer = useCurrentUser()
  const superAdmin = useSuperAdmin()
  const [load, setLoad] = useState<Load>({ status: 'loading' })
  const [attempt, setAttempt] = useState(0)
  const [editing, setEditing] = useState(false)
  const [notice, setNotice] = useState('')
  const noticeRef = useRef<HTMLDivElement>(null)
  const editRef = useRef<HTMLButtonElement>(null)

  useEffect(() => {
    let active = true
    fetchOrganizationProfile().then(
      (profile) => active && setLoad({ status: 'ready', profile }),
      () => active && setLoad({ status: 'error' }),
    )
    return () => {
      active = false
    }
  }, [attempt])

  const canEdit = superAdmin.status === 'ready' && superAdmin.superAdminId === viewer.id

  function saved(profile: OrganizationProfile) {
    setLoad({ status: 'ready', profile })
    setEditing(false)
    flushSync(() => setNotice(content.saved))
    noticeRef.current?.focus()
  }

  return (
    <>
      <h1 className="text-2xl tracking-tight sm:text-3xl">{content.title}</h1>
      <p className="mt-2 max-w-2xl text-text-gray">{content.subtitle}</p>

      <div role="status" ref={noticeRef} tabIndex={-1} className="rounded-lg focus:outline-none">
        {notice && (
          <p className="mt-6 flex max-w-3xl items-center gap-2 rounded-lg border border-status-approved-fg/25 bg-status-approved-bg px-4 py-3 text-sm font-medium text-status-approved-fg">
            <CircleCheck aria-hidden="true" className="size-4 shrink-0" strokeWidth={2} />
            {notice}
          </p>
        )}
      </div>

      {load.status === 'loading' ? (
        <p role="status" className="mt-6 flex items-center gap-2 text-sm font-medium text-text-gray">
          <LoaderCircle aria-hidden="true" className="size-4 motion-safe:animate-spin" strokeWidth={1.75} />
          {content.loading}
        </p>
      ) : load.status === 'error' ? (
        <div role="alert" className="mt-6 flex max-w-3xl flex-wrap items-center gap-3 rounded-lg border border-status-rejected-fg/25 bg-status-rejected-bg px-4 py-3 text-sm text-status-rejected-fg">
          <span className="font-medium">{content.loadFailed}</span>
          <Button variant="secondary" size="sm" onClick={() => { setLoad({ status: 'loading' }); setAttempt((count) => count + 1) }}>
            {content.retry}
          </Button>
        </div>
      ) : (
        <section aria-labelledby="organization-profile-title" className="mt-6 max-w-3xl rounded-xl border border-beige bg-white p-5 sm:p-6">
          <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
            <h2 id="organization-profile-title" className="text-lg">{content.detailsTitle}</h2>
            {canEdit && !editing && (
              <Button ref={editRef} size="sm" onClick={() => { setNotice(''); setEditing(true) }}>
                <Pencil aria-hidden="true" className="size-4" strokeWidth={1.75} />
                {content.edit}
              </Button>
            )}
          </div>
          {editing ? (
            <ProfileForm
              initial={load.profile}
              onSaved={saved}
              onCancel={() => {
                setEditing(false)
                // After the form is gone, focus Edit again.
                requestAnimationFrame(() => editRef.current?.focus())
              }}
            />
          ) : (
            <ProfileView profile={load.profile} />
          )}
          {!canEdit && superAdmin.status === 'ready' && (
            <p className="mt-5 flex items-start gap-2 border-t border-beige pt-4 text-sm text-text-gray">
              <Info aria-hidden="true" className="mt-0.5 size-4 shrink-0 text-maroon" strokeWidth={1.75} />
              {content.readOnly}
            </p>
          )}
        </section>
      )}
    </>
  )
}

/** A label and its value, as on a staff member's page (14px bold maroon label, 16px maroon value). */
function Row({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="grid gap-1 py-3 first:pt-0 sm:grid-cols-[11rem_minmax(0,1fr)] sm:items-baseline sm:gap-6">
      <dt className="text-sm font-bold text-maroon">{label}</dt>
      <dd className="min-w-0 text-base break-words text-maroon">{children}</dd>
    </div>
  )
}

/** A saved link, opened in a new tab (its full address is shown); "Not set" when there is none. */
function LinkValue({ href, label }: { href: string; label: string }) {
  if (!href) return <span className="text-text-gray">{content.notSet}</span>
  return (
    <a href={href} target="_blank" rel="noopener noreferrer" aria-label={content.opensInNewTab.replace('{label}', label)}
      className="inline-flex max-w-full items-start gap-1 rounded-sm break-all text-maroon underline underline-offset-2 hover:text-maroon-secondary">
      {href}
      <ExternalLink aria-hidden="true" className="mt-1 size-3.5 shrink-0" strokeWidth={1.75} />
    </a>
  )
}

export function ProfileView({ profile }: { profile: OrganizationProfile }) {
  const notSet = <span className="text-text-gray">{content.notSet}</span>
  return (
    <dl className="divide-y divide-beige">
      <Row label={content.fields.name.label}>{profile.name || notSet}</Row>
      <Row label={content.fields.email.label}>
        {profile.email
          ? <EmailDetail email={profile.email} copyLabel={content.copyEmail} copiedText={content.copied} failedText={content.copyFailed} />
          : notSet}
      </Row>
      <Row label={content.fields.description.label}>
        {profile.description ? <span className="whitespace-pre-line">{profile.description}</span> : notSet}
      </Row>
      {/* The National Address (when it is the saved location): its five values in one box (two columns on wider screens). */}
      {profile.location === 'national' && <div className="py-3">
        <dt className="text-sm font-bold text-maroon">{content.nationalAddressTitle}</dt>
        <dd className="mt-2">
          <dl className="grid gap-4 rounded-lg border border-beige p-4 sm:grid-cols-2">
            {NATIONAL_ADDRESS_FIELDS.map((name) => (
              <div key={name} className="min-w-0">
                <dt className="text-sm font-medium text-text-gray">{content.fields[name].label}</dt>
                <dd className="mt-1 text-base break-words text-maroon">{profile[name] || notSet}</dd>
              </div>
            ))}
          </dl>
        </dd>
      </div>}
      {/* The address saved as one text before the National Address: only until the National Address is saved. */}
      {showsPreviousAddress(profile) && (
        <Row label={content.previousAddress.label}><span className="whitespace-pre-line">{profile.previousAddress}</span></Row>
      )}
      {/* The Google Maps link: the saved location, or one saved before the location choice. */}
      {(profile.location === 'maps' || profile.mapsUrl) && (
        <Row label={content.fields.mapsUrl.label}><LinkValue href={profile.mapsUrl} label={content.fields.mapsUrl.label} /></Row>
      )}
      <Row label={content.fields.website.label}><LinkValue href={profile.website} label={content.fields.website.label} /></Row>
    </dl>
  )
}

/** The value that can be left empty; every other one has the red asterisk. */
const OPTIONAL: readonly OrganizationProfileField[] = ['website']

const locationOptions = ORGANIZATION_LOCATIONS.map((value) => ({ value, label: content.location.options[value] }))

/** The message for a problem. Every value but the website can be missing. */
function problemText(key: OrganizationProfileErrorKey, problem: OrganizationProfileProblem): string {
  if (problem === 'required') return content.errors.required[key as keyof typeof content.errors.required]
  if (problem === 'email') return content.errors.emailInvalid
  if (problem === 'url') return content.errors.urlInvalid
  if (problem === 'mapsUrl') return content.errors.mapsUrlInvalid
  if (problem === 'buildingNumber') return content.errors.buildingNumberInvalid
  if (problem === 'postalCode') return content.errors.postalCodeInvalid
  return content.errors.tooLong.replace('{max}', String(ORGANIZATION_PROFILE_MAX[key]))
}

/** The problems in the form's order. */
const ERROR_ORDER: readonly OrganizationProfileErrorKey[] = ORGANIZATION_PROFILE_FIELDS

export function ProfileForm({ initial, onSaved, onCancel }: { initial: OrganizationProfile; onSaved: (profile: OrganizationProfile) => void; onCancel: () => void }) {
  const [values, setValues] = useState<OrganizationProfile>(initial)
  const [errors, setErrors] = useState<Partial<Record<OrganizationProfileErrorKey, string>>>({})
  const [busy, setBusy] = useState(false)
  const [refused, setRefused] = useState<string>()
  // Cancel with unsaved changes asks first (as leaving the page does).
  const [confirmingCancel, setConfirmingCancel] = useState(false)
  const refs = useRef<Partial<Record<OrganizationProfileField, HTMLInputElement | HTMLTextAreaElement | null>>>({})
  const refusedRef = useRef<HTMLDivElement>(null)
  const dirty = values.location !== initial.location || ORGANIZATION_PROFILE_FIELDS.some((field) => values[field] !== initial[field])
  const locationFieldsId = useId()
  // Read out after the location choice changes: which fields are shown now.
  const [locationShown, setLocationShown] = useState('')

  const change = (field: OrganizationProfileField) => (value: string) => {
    setValues((current) => ({ ...current, [field]: value }))
    if (errors[field]) setErrors((current) => ({ ...current, [field]: undefined }))
  }

  // The location: one of two. What was typed for the other one stays (shown again if chosen again) but isn't
  // checked or saved; its errors are cleared while it is hidden.
  const chooseLocation = (location: OrganizationLocation) => {
    setValues((current) => ({ ...current, location }))
    setErrors((current) => {
      const updated = { ...current }
      for (const key of [...LOCATION_VALUES.national, ...LOCATION_VALUES.maps]) updated[key] = undefined
      return updated
    })
    setLocationShown(content.location.shown[location])
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (busy) return
    const problems = organizationProfileProblems(values)
    const found = Object.fromEntries(
      ERROR_ORDER.filter((key) => problems[key]).map((key) => [key, problemText(key, problems[key]!)]),
    ) as Partial<Record<OrganizationProfileErrorKey, string>>
    setErrors(found)
    const first = ERROR_ORDER.find((key) => found[key])
    if (first) {
      refs.current[first]?.focus()
      return
    }
    setBusy(true)
    setRefused(undefined)
    try {
      const saved = await saveOrganizationProfile(values)
      onSaved(saved)
    } catch (error) {
      // What was typed stays in the form.
      setBusy(false)
      flushSync(() => setRefused(content.failures[error instanceof OrganizationProfileError ? error.reason : 'failed']))
      refusedRef.current?.focus()
    }
  }

  // Every value is required (*) but the website. The building number and postal code have no maxLength: a longer
  // number pasted is refused with a message, not cut short.
  const field = (name: OrganizationProfileField) => ({
    name,
    label: content.fields[name].formLabel ?? content.fields[name].label,
    placeholder: content.fields[name].placeholder,
    hint: content.fields[name].hint,
    required: !OPTIONAL.includes(name),
    maxLength: name === 'buildingNumber' || name === 'postalCode' ? undefined : ORGANIZATION_PROFILE_MAX[name],
    value: values[name],
    error: errors[name],
  })
  const input = (name: OrganizationProfileField, props: Record<string, unknown> = {}) => (
    <TextField {...field(name)} ref={(element) => { refs.current[name] = element }} onChange={(event) => change(name)(event.target.value)} {...props} />
  )

  return (
    <form noValidate onSubmit={(event) => void submit(event)} className="space-y-5">
      {refused && <RefusedBox ref={refusedRef} title={content.notSaved} messages={[refused]} />}
      <TextField {...field('name')} ref={(element) => { refs.current.name = element }} autoComplete="organization"
        onChange={(event) => change('name')(event.target.value)} />
      <TextField {...field('email')} ref={(element) => { refs.current.email = element }} type="email" autoComplete="email" spellCheck={false}
        onChange={(event) => change('email')(event.target.value)} />
      <TextAreaField {...field('description')} ref={(element) => { refs.current.description = element }} rows={4}
        onChange={(event) => change('description')(event.target.value)} />
      {/* The location, one of two: the National Address or a Google Maps link. Only the chosen one's fields show. */}
      <RadioGroup
        name="location"
        legend={content.location.legend}
        options={locationOptions}
        value={values.location}
        onChange={chooseLocation}
        requiredMark
        controls={locationFieldsId}
        announcement={locationShown}
      />
      <div id={locationFieldsId} className="space-y-5">
      {/* The address saved as one text before the National Address: read-only, until the National Address is saved;
          shown with the National Address fields, for reference. */}
      {values.location === 'national' && showsPreviousAddress(initial) && (
        <div className="rounded-lg border border-beige p-4">
          <p className="text-sm font-bold text-maroon">{content.previousAddress.label}</p>
          <p className="mt-1 text-base break-words whitespace-pre-line text-maroon">{initial.previousAddress}</p>
          <p className="mt-3 flex items-start gap-2 text-sm text-text-gray">
            <Info aria-hidden="true" className="mt-0.5 size-4 shrink-0 text-maroon" strokeWidth={1.75} />
            {content.previousAddress.note}
          </p>
        </div>
      )}
      {/* The National Address: five required values (two columns on wider screens); or the Google Maps link. */}
      {values.location === 'national' ? (
        <div className="grid items-start gap-5 sm:grid-cols-2 sm:gap-4">
          {input('buildingNumber', { inputMode: 'numeric' })}
          {input('streetName', { autoComplete: 'address-line1' })}
          {input('district', { autoComplete: 'address-level3' })}
          {input('city', { autoComplete: 'address-level2' })}
          {input('postalCode', { inputMode: 'numeric', autoComplete: 'postal-code' })}
        </div>
      ) : (
        input('mapsUrl', { type: 'url', inputMode: 'url', spellCheck: false })
      )}
      </div>
      <TextField {...field('website')} ref={(element) => { refs.current.website = element }} type="url" inputMode="url" autoComplete="url" spellCheck={false}
        onChange={(event) => change('website')(event.target.value)} />
      <div className="flex flex-col-reverse gap-3 border-t border-beige pt-5 sm:flex-row sm:justify-end">
        <Button variant="secondary" aria-disabled={busy || undefined} onClick={() => { if (!busy) { if (dirty) setConfirmingCancel(true); else onCancel() } }}>{content.cancel}</Button>
        <Button type="submit" aria-disabled={busy || undefined}>
          {busy && <LoaderCircle aria-hidden="true" className="size-4 motion-safe:animate-spin" strokeWidth={1.75} />}
          {busy ? content.saving : content.save}
        </Button>
      </div>
      <UnsavedChangesGuard when={dirty && !busy} text={content.discard} />
      <ConfirmDialog open={confirmingCancel} title={content.discard.title} description={content.discard.description}
        cancelLabel={content.discard.keep} confirmLabel={content.discard.discard}
        onConfirm={() => { setConfirmingCancel(false); onCancel() }} onCancel={() => setConfirmingCancel(false)} />
    </form>
  )
}
