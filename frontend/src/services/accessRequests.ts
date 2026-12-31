/*
 * Requests to use Hawkim, handled by the access-requests Edge Function (supabase/functions/access-requests).
 * The browser never reads the requests table; the function checks the review link's secret token.
 */

import { FunctionsFetchError, FunctionsHttpError } from '@supabase/supabase-js'
import { NATIONAL_ADDRESS_REQUEST_FIELDS, normalizePhone, type RequestValues } from '../lib/accessRequest'
import { nationalAddressValue } from '../lib/organizationDetails'
import { supabase } from './supabase'

export type AccessRequestStatus = 'pending' | 'accepted' | 'rejected'

export interface AccessRequestView {
  organization: string
  contactName: string
  /** Only on requests sent before Position was removed from the form. */
  jobTitle?: string | null
  email: string
  phone: string
  approxUsers: number
  message: string
  /** The organization's details: null (or missing) on requests sent before the form asked for them. */
  organizationEmail?: string | null
  /** The address as one text: only on requests sent before the National address (20261230120000). */
  organizationAddress?: string | null
  /** The National address: null (or missing) on requests sent before it. */
  organizationBuildingNumber?: string | null
  organizationStreetName?: string | null
  organizationDistrict?: string | null
  organizationCity?: string | null
  organizationPostalCode?: string | null
  organizationMapsUrl?: string | null
  organizationWebsite?: string | null
  organizationDescription?: string | null
  status: AccessRequestStatus
  createdAt: string
  decidedAt: string | null
  expired: boolean
  accountExists: boolean
}

type Result<T> = { ok: true; data: T } | { ok: false; status: number; error: string; data?: Record<string, unknown> }

async function call<T>(body: Record<string, unknown>): Promise<Result<T>> {
  const { data, error } = await supabase().functions.invoke('access-requests', { body })
  if (!error) return { ok: true, data: data as T }
  if (error instanceof FunctionsHttpError) {
    const response = error.context as Response
    const payload = (await response.json().catch(() => ({}))) as Record<string, unknown>
    return { ok: false, status: response.status, error: String(payload.error ?? 'failed'), data: payload }
  }
  return { ok: false, status: 0, error: error instanceof FunctionsFetchError ? 'not-connected' : 'failed' }
}

/**
 * `organization-taken` / `email-taken`: an earlier request (whatever its status) already has this organization name / contact email.
 * `email-registered`: the contact email already belongs to an account (any organization, deactivated included).
 * `organization-email-same`: the organization email is the contact email (ignoring case and spaces).
 */
export type SubmitFailure = 'invalid' | 'organization-taken' | 'email-taken' | 'email-registered' | 'organization-email-same' | 'not-connected' | 'failed'

/**
 * Sends the Request Hawkim form. `website` is a hidden field that only bots fill in. Only the chosen location is
 * sent (20261230120000): the five National address fields or the Google Maps link; the other one goes as ''.
 */
export async function submitAccessRequest(values: RequestValues, website = ''): Promise<{ ok: true } | { ok: false; reason: SubmitFailure }> {
  const national = values.organizationLocation === 'national'
  const result = await call<{ ok: true }>({
    action: 'submit',
    organization: values.organization.trim(),
    contactName: values.contactName.trim(),
    email: values.email.trim(),
    phone: normalizePhone(values.phone) ?? values.phone.trim(),
    approxUsers: Number(values.approxUsers.trim()),
    message: values.message.trim(),
    // The organization's details; the real Website is `organizationWebsite` (`website` is the field for bots).
    organizationEmail: values.organizationEmail.trim(),
    organizationLocation: values.organizationLocation,
    // The National address: trimmed, the building number and postal code with Arabic-Indic digits as 0 to 9.
    ...Object.fromEntries(NATIONAL_ADDRESS_REQUEST_FIELDS.map(([field, saved]) => [field, national ? nationalAddressValue(saved, values[field]) : ''])),
    organizationMapsUrl: national ? '' : values.organizationMapsUrl.trim(),
    organizationWebsite: values.organizationWebsite.trim(),
    organizationDescription: values.organizationDescription.trim(),
    website,
  })
  if (result.ok) return { ok: true }
  if (result.error === 'invalid') return { ok: false, reason: 'invalid' }
  if (result.error === 'organization_taken') return { ok: false, reason: 'organization-taken' }
  if (result.error === 'email_taken') return { ok: false, reason: 'email-taken' }
  if (result.error === 'email_registered') return { ok: false, reason: 'email-registered' }
  if (result.error === 'organization_email_same') return { ok: false, reason: 'organization-email-same' }
  return { ok: false, reason: result.error === 'not-connected' ? 'not-connected' : 'failed' }
}

export type ViewFailure = 'not-found' | 'not-connected' | 'failed'

export async function viewAccessRequest(id: string, token: string): Promise<{ ok: true; request: AccessRequestView } | { ok: false; reason: ViewFailure }> {
  const result = await call<{ request: AccessRequestView }>({ action: 'view', id, token })
  if (result.ok) return { ok: true, request: result.data.request }
  if (result.error === 'not_found') return { ok: false, reason: 'not-found' }
  return { ok: false, reason: result.error === 'not-connected' ? 'not-connected' : 'failed' }
}

/** `organization-taken`: an organization already uses Hawkim under the request's name (20261209130000). */
export type DecideFailure = 'not-found' | 'already-decided' | 'expired' | 'email-in-use' | 'organization-taken' | 'account-failed' | 'not-connected' | 'failed'

/** Accepts or rejects a request. After accepting, `emailSent` says whether the welcome email went out. */
export async function decideAccessRequest(id: string, token: string, decision: 'accept' | 'reject'): Promise<{ ok: true; emailSent: boolean } | { ok: false; reason: DecideFailure }> {
  const result = await call<{ ok: true; emailSent?: boolean }>({ action: decision, id, token })
  if (result.ok) return { ok: true, emailSent: result.data.emailSent ?? true }
  const reasons: Record<string, DecideFailure> = {
    not_found: 'not-found', already_decided: 'already-decided', expired: 'expired',
    email_in_use: 'email-in-use', organization_taken: 'organization-taken', account_failed: 'account-failed', 'not-connected': 'not-connected',
  }
  return { ok: false, reason: reasons[result.error] ?? 'failed' }
}
