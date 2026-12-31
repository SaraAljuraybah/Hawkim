import { useEffect, useId, useRef, useState, type FormEvent, type MouseEvent } from 'react'
import { flushSync } from 'react-dom'
import { LoaderCircle } from 'lucide-react'
import { MessageScreen } from '../components/layout/MessageScreen'
import { PageBackLink } from '../components/layout/PageBackLink'
import { Button } from '../components/ui/Button'
import { FieldGroup } from '../components/ui/FieldGroup'
import { PhoneField } from '../components/ui/PhoneField'
import { RadioGroup } from '../components/ui/RadioGroup'
import { TextAreaField } from '../components/ui/TextAreaField'
import { TextField } from '../components/ui/TextField'
import { FORM_CARD } from '../components/ui/formCard'
import { requestHawkimEn } from '../content/accessRequest.en'
import { useDocumentTitle } from '../hooks/useDocumentTitle'
import {
  failureField,
  LOCATION_FIELDS,
  recheckedOnChange,
  REQUEST_ERROR_ORDER,
  requestProblems,
  type RequestErrorKey,
  type RequestField,
  type RequestValues,
  type FieldProblem,
} from '../lib/accessRequest'
import { ORGANIZATION_DETAIL_MAX, ORGANIZATION_LOCATIONS, type OrganizationLocation } from '../lib/organizationDetails'
import { submitAccessRequest, type SubmitFailure } from '../services/accessRequests'

const content = requestHawkimEn
/** Longest message (the database and the function allow 2000 characters). */
const MESSAGE_MAX = 2000
const EMPTY: RequestValues = {
  organization: '', contactName: '', email: '', phone: '',
  organizationEmail: '', organizationMapsUrl: '', organizationWebsite: '', organizationDescription: '',
  organizationBuildingNumber: '', organizationStreetName: '', organizationDistrict: '', organizationCity: '', organizationPostalCode: '',
  approxUsers: '', message: '',
  // The National address is chosen first; the Google Maps link is the other choice.
  organizationLocation: 'national',
}
const locationOptions = ORGANIZATION_LOCATIONS.map((value) => ({ value, label: content.location.options[value] }))
/**
 * A field's error. The Contact person group's fields are labelled only Name, Email and Phone, so their
 * "required" names the contact person; every other message reads the same for any field.
 */
function errorText(field: RequestField, problem: FieldProblem): string {
  if (problem === 'required' && (field === 'contactName' || field === 'email' || field === 'phone')) return content.errors.contactRequired[field]
  return content.errors[problem]
}
type Problems = ReturnType<typeof requestProblems>
/** The message shown for a field, with these problems (undefined: none). */
function messageFor(key: RequestErrorKey, problems: Problems): string | undefined {
  const problem = problems[key]
  return problem ? errorText(key, problem) : undefined
}
/**
 * Pressing a way off the page (Back to Home) doesn't take focus from the field being typed in, so the field
 * isn't left (and its check doesn't flash an error) just before the page changes. The click still works.
 */
const keepFocus = (event: MouseEvent) => event.preventDefault()

/**
 * "/request-hawkim": the public Request Hawkim form. The access-requests Edge Function stores the
 * request, emails the Hawkim team a review link and sends the requester a confirmation.
 */
export function RequestHawkimPage() {
  useDocumentTitle(content.pageTitle)
  const [values, setValues] = useState<RequestValues>(EMPTY)
  const [errors, setErrors] = useState<Partial<Record<RequestErrorKey, string>>>({})
  const [failure, setFailure] = useState('')
  const [sending, setSending] = useState(false)
  const [sent, setSent] = useState(false)
  const website = useRef<HTMLInputElement>(null)
  const refs = useRef<Partial<Record<RequestField, HTMLInputElement | HTMLTextAreaElement | null>>>({})
  const titleRef = useRef<HTMLHeadingElement>(null)
  const locationFieldsId = useId()
  // Read out after the location choice changes: which fields are shown now.
  const [locationShown, setLocationShown] = useState('')

  // The form's first field.
  useEffect(() => refs.current.organization?.focus(), [])
  useEffect(() => {
    if (sent) titleRef.current?.focus()
  }, [sent])

  // Like Change Password: a field is checked when it is left ("required" included), then as they type; Send
  // Request checks all of them. A change also re-checks what depends on the field (recheckedOnChange).
  const [touched, setTouched] = useState<Partial<Record<RequestErrorKey, boolean>>>({})
  // Fields showing a refusal from the server (the organization name or an email is taken): it stays until the
  // field is changed, as leaving the field can't check it again.
  const fromServer = useRef(new Set<RequestField>())

  const set = (field: RequestField) => (event: { target: { value: string } }) => {
    const next = { ...values, [field]: event.target.value }
    const problems = requestProblems(next)
    const rechecked = recheckedOnChange(field)
    for (const key of rechecked) fromServer.current.delete(key)
    setValues(next)
    setErrors((current) => {
      const updated = { ...current }
      for (const key of rechecked) {
        if (touched[key]) updated[key] = messageFor(key, problems)
        else if (key === field) updated[key] = undefined
      }
      return updated
    })
  }
  // The location: one of two. What was typed for the other one stays (it is shown again if chosen again) but is
  // neither checked nor sent; its errors are cleared while it is hidden.
  const chooseLocation = (location: OrganizationLocation) => {
    setValues((current) => ({ ...current, organizationLocation: location }))
    setErrors((current) => {
      const updated = { ...current }
      for (const key of [...LOCATION_FIELDS.national, ...LOCATION_FIELDS.maps]) {
        updated[key] = undefined
        fromServer.current.delete(key)
      }
      return updated
    })
    setLocationShown(content.location.shown[location])
  }
  // Leaving a field checks it.
  const check = (field: RequestField) => () => {
    if (fromServer.current.has(field)) return
    const problems = requestProblems(values)
    setTouched((current) => ({ ...current, [field]: true }))
    setErrors((current) => ({ ...current, [field]: messageFor(field, problems) }))
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (sending) return
    setFailure('')
    const problems = requestProblems(values)
    setTouched(Object.fromEntries(REQUEST_ERROR_ORDER.map((key) => [key, true])))
    const first = REQUEST_ERROR_ORDER.find((key) => problems[key])
    if (first) {
      // Render the messages before moving focus, so screen readers announce the first one.
      flushSync(() => setErrors(Object.fromEntries(REQUEST_ERROR_ORDER.map((key) => [key, messageFor(key, problems)]))))
      fromServer.current.clear()
      refs.current[first]?.focus()
      return
    }
    setSending(true)
    const result = await submitAccessRequest(values, website.current?.value ?? '')
    setSending(false)
    if (result.ok) {
      setSent(true)
      return
    }
    // Refused because of one field (the organization name or the email is taken): its error, and focus there.
    const onField = failureField(result.reason)
    if (onField) {
      fromServer.current.add(onField.field)
      flushSync(() => setErrors((current) => ({ ...current, [onField.field]: content.errors[onField.error] })))
      refs.current[onField.field]?.focus()
      return
    }
    const messages: Record<SubmitFailure, string> = {
      invalid: content.errors.failed,
      'organization-taken': content.errors.organizationTaken,
      'email-taken': content.errors.emailTaken,
      'email-registered': content.errors.emailRegistered,
      'organization-email-same': content.errors.sameEmail,
      'not-connected': content.errors.notConnected,
      failed: content.errors.failed,
    }
    setFailure(messages[result.reason])
  }

  if (sent) {
    const text = content.sent.text.replace('{name}', values.contactName.trim()).replace('{email}', values.email.trim())
    return (
      <MessageScreen titleRef={titleRef} title={content.sent.title} text={text} logoAlt={content.logoAlt}>
        <Button to={content.sent.action.href} size="lg">{content.sent.action.label}</Button>
      </MessageScreen>
    )
  }

  // Required (with the red asterisk) unless `required: false` is passed: the website.
  const field = (name: Exclude<RequestField, 'message' | 'organizationDescription'>, props: Record<string, unknown> = {}) => (
    <TextField
      ref={(element: HTMLInputElement | null) => { refs.current[name] = element }}
      name={name}
      label={content.fields[name]}
      required
      value={values[name]}
      error={errors[name]}
      onChange={set(name)}
      onBlur={check(name)}
      {...props}
    />
  )
  const linkProps = { type: 'url', inputMode: 'url', autoCapitalize: 'none', spellCheck: false, hint: content.fields.linkHint }

  return (
    <div className="relative">
      <PageBackLink to={content.backLink.href} label={content.backLink.label} onMouseDown={keepFocus} />
      <MessageScreen title={content.title} text={content.text} logoAlt={content.logoAlt}>
      <form noValidate onSubmit={submit} className={`${FORM_CARD} w-[min(30rem,calc(100vw-2rem))] space-y-5 text-left`}>
        {failure && <p role="alert" className="text-sm text-status-rejected-fg">{failure}</p>}
        {/* The organization first, then its contact person, each in a bordered group. The location choice is inside
            Organization, without a box of its own (no double border). */}
        <FieldGroup legend={content.groups.organization}>
          {field('organization', { autoComplete: 'organization', maxLength: 200 })}
          {/* The organization's details, with the Organization Profile's rules. */}
          {field('organizationEmail', {
            type: 'email', autoCapitalize: 'none', spellCheck: false, maxLength: ORGANIZATION_DETAIL_MAX.email,
            placeholder: content.fields.organizationEmailPlaceholder,
          })}
          {/* The location, one of two: the National address (five fields; the two numbers accept Arabic-Indic digits
              too) or a Google Maps link. Only the chosen one's fields show, all required. */}
          <RadioGroup
            name="organizationLocation"
            legend={content.location.legend}
            options={locationOptions}
            value={values.organizationLocation}
            onChange={chooseLocation}
            requiredMark
            controls={locationFieldsId}
            announcement={locationShown}
          />
          <div id={locationFieldsId} className="space-y-5">
            {values.organizationLocation === 'national' ? (
              <>
                {field('organizationBuildingNumber', { inputMode: 'numeric', hint: content.fields.buildingNumberHint })}
                {field('organizationStreetName', { autoComplete: 'address-line1', maxLength: ORGANIZATION_DETAIL_MAX.streetName })}
                {field('organizationDistrict', { autoComplete: 'address-level3', maxLength: ORGANIZATION_DETAIL_MAX.district })}
                {field('organizationCity', { autoComplete: 'address-level2', maxLength: ORGANIZATION_DETAIL_MAX.city })}
                {field('organizationPostalCode', { inputMode: 'numeric', autoComplete: 'postal-code', hint: content.fields.postalCodeHint })}
              </>
            ) : (
              field('organizationMapsUrl', {
                ...linkProps, maxLength: ORGANIZATION_DETAIL_MAX.mapsUrl, placeholder: content.fields.organizationMapsUrlPlaceholder,
              })
            )}
          </div>
          {field('organizationWebsite', {
            ...linkProps, required: false, autoComplete: 'url', maxLength: ORGANIZATION_DETAIL_MAX.website,
            placeholder: content.fields.organizationWebsitePlaceholder,
          })}
          <TextAreaField
            ref={(element: HTMLTextAreaElement | null) => { refs.current.organizationDescription = element }}
            name="organizationDescription"
            label={content.fields.organizationDescription}
            placeholder={content.fields.organizationDescriptionPlaceholder}
            required
            rows={4}
            maxLength={ORGANIZATION_DETAIL_MAX.description}
            resizable={false}
            counter={content.fields.organizationDescriptionCounter
              .replace('{count}', String(values.organizationDescription.length)).replace('{max}', String(ORGANIZATION_DETAIL_MAX.description))}
            value={values.organizationDescription}
            error={errors.organizationDescription}
            onChange={set('organizationDescription')}
            onBlur={check('organizationDescription')}
          />
          {field('approxUsers', { type: 'number', inputMode: 'numeric', min: 1, max: 100000 })}
        </FieldGroup>
        <FieldGroup legend={content.groups.contact}>
          {field('contactName', { autoComplete: 'name', maxLength: 100 })}
          {field('email', { type: 'email', autoComplete: 'email', autoCapitalize: 'none', spellCheck: false })}
          {/* "+9665" before the field and the 8 digits in it; values.phone keeps "+9665" and the digits */}
          <PhoneField
            ref={(element: HTMLInputElement | null) => { refs.current.phone = element }}
            name="phone"
            label={content.fields.phone}
            required
            requiredMark
            autoComplete="tel-national"
            hint={content.fields.phoneHint}
            invalidMessage={content.errors.phone}
            value={values.phone}
            error={errors.phone}
            onChange={(phone) => set('phone')({ target: { value: phone } })}
            onBlur={check('phone')}
          />
        </FieldGroup>
        <TextAreaField
          ref={(element: HTMLTextAreaElement | null) => { refs.current.message = element }}
          name="message"
          label={content.fields.message}
          placeholder={content.fields.messagePlaceholder}
          rows={4}
          maxLength={MESSAGE_MAX}
          resizable={false}
          counter={content.fields.messageCounter.replace('{count}', String(values.message.length)).replace('{max}', String(MESSAGE_MAX))}
          value={values.message}
          error={errors.message}
          onChange={set('message')}
          onBlur={check('message')}
        />
        {/* Hidden from people (and screen readers); bots tend to fill it in. */}
        <input ref={website} name="website" type="text" tabIndex={-1} autoComplete="off" aria-hidden="true" className="hidden" defaultValue="" />
        <Button type="submit" className="w-full" aria-disabled={sending || undefined}>
          {sending && <LoaderCircle aria-hidden="true" className="size-4 motion-safe:animate-spin" strokeWidth={1.75} />}
          {content.submit}
        </Button>
        <Button to={content.backLink.href} variant="secondary" className="w-full" onMouseDown={keepFocus}>{content.backLink.label}</Button>
      </form>
      </MessageScreen>
    </div>
  )
}
