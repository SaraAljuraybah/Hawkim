// "Request Hawkim": requests to use Hawkim, reviewed by the Hawkim team (see the migration
// 20261106130000_access_requests.sql). Called by the website with a JSON body { action, ... }:
//   submit  the public form: stores the request, emails the team a review link, confirms to the requester
//   view    the review page: the request, when the review link's id and token match
//   accept  creates the requester's account as the organization's Super Admin and emails them a link to set their password
//   reject  marks the request rejected and tells the requester
//
// Secrets (Dashboard → Edge Functions → Secrets):
//   SNDR_API_KEY       the SNDR API key with the "send" scope (shared with send-email)
//   HAWKIM_SECRET_KEY  optional; the Supabase secret key. Default: SUPABASE_SERVICE_ROLE_KEY,
//                      which Supabase provides to Edge Functions
// Optional settings: SITE_URL (default https://www.tryhawkim.com), REQUESTS_TO (default
// requests@tryhawkim.com), ADMIN_DEPARTMENT (default information-technology), SNDR_FROM, SNDR_API_URL.
//
// Deploy with JWT verification off (the form is public; the website calls it with the publishable key):
//   supabase functions deploy access-requests --no-verify-jwt

import { renderEmail } from "../send-email/templates.ts"
import { detailsTable, esc, normalizePhone, type RequestForm, sameEmails, validateForm } from "./form.ts"

export { detailsTable, normalizePhone, sameEmails, validateForm, type RequestForm }

const env = (name: string, fallback = "") => Deno.env.get(name) ?? fallback
const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
}
const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { ...CORS, "Content-Type": "application/json" } })
const fail = (status: number, error: string, extra: Record<string, unknown> = {}) => json(status, { error, ...extra })

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const TOKEN = /^[A-Za-z0-9_-]{43}$/

// ---------- Validation ----------


// ---------- Review link token ----------

function newToken(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(32))
  return btoa(String.fromCharCode(...bytes)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "")
}
async function sha256Hex(text: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text))
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, "0")).join("")
}

// ---------- Supabase (database functions and Auth admin) ----------

function supabaseHeaders(): Record<string, string> {
  const key = env("HAWKIM_SECRET_KEY") || env("SUPABASE_SERVICE_ROLE_KEY")
  return { apikey: key, Authorization: `Bearer ${key}`, "Content-Type": "application/json" }
}

class DbError extends Error {}

async function rpc<T>(name: string, args: Record<string, unknown>): Promise<T> {
  const res = await fetch(`${env("SUPABASE_URL").replace(/\/$/, "")}/rest/v1/rpc/${name}`, {
    method: "POST", headers: supabaseHeaders(), body: JSON.stringify(args),
  })
  const body = await res.json().catch(() => null)
  if (!res.ok) throw new DbError(String(body?.message ?? `rpc ${name} ${res.status}`))
  return body as T
}

type LinkResult = { id: string; action_link: string }

/** Creates the account (or finds it, if the email already has a sign-in account) and returns a set-password link. */
async function accountLink(email: string, data: Record<string, unknown>, redirectTo: string): Promise<LinkResult> {
  const url = `${env("SUPABASE_URL").replace(/\/$/, "")}/auth/v1/admin/generate_link`
  const call = (type: string, extra: Record<string, unknown>) =>
    fetch(url, { method: "POST", headers: supabaseHeaders(), body: JSON.stringify({ type, email, redirect_to: redirectTo, ...extra }) })
  let res = await call("invite", { data })
  if (res.status === 422) res = await call("recovery", {}) // a sign-in account already exists (without a Hawkim profile)
  const body = await res.json().catch(() => null)
  if (!res.ok || !body?.id || !body?.action_link) throw new Error(`generate_link ${res.status}: ${JSON.stringify(body)?.slice(0, 200)}`)
  return { id: body.id, action_link: body.action_link }
}

// ---------- Email ----------

async function sendEmail(to: string, subject: string, html: string): Promise<void> {
  const res = await fetch(env("SNDR_API_URL", "https://api.sndr.sh/v1/send"), {
    method: "POST",
    headers: { Authorization: `Bearer ${env("SNDR_API_KEY")}`, "Content-Type": "application/json" },
    body: JSON.stringify({ from: env("SNDR_FROM", "Hawkim <no-reply@mail.tryhawkim.com>"), to: [to], subject, html }),
  })
  if (!res.ok) throw new Error(`SNDR ${res.status}: ${(await res.text()).slice(0, 200)}`)
}


// ---------- Actions ----------

type StoredRequest = {
  id: string; organization: string; contact_name: string; job_title: string | null; email: string; phone: string
  approx_users: number; message: string; status: "pending" | "accepted" | "rejected"; created_at: string
  decided_at: string | null; expired: boolean; account_exists: boolean
  /** null on requests sent before the form asked for them. */
  organization_email: string | null; organization_address: string | null; organization_maps_url: string | null
  organization_website: string | null; organization_description: string | null
  /** The National address (20261230120000): null on requests sent before it; those have organization_address. */
  organization_building_number: string | null; organization_street_name: string | null; organization_district: string | null
  organization_city: string | null; organization_postal_code: string | null
}

async function submit(input: Record<string, unknown>): Promise<Response> {
  // A hidden field people never fill in: if it has a value, a bot filled the form. Pretend it worked.
  if (typeof input.website === "string" && input.website.trim()) return json(200, { ok: true })
  const checked = validateForm(input)
  if ("invalid" in checked) return fail(400, "invalid", { fields: checked.invalid })
  const f = checked.form
  // PBI 1: the organization email must be different from the contact person's (the website shows it on that field).
  if (sameEmails(f)) return fail(400, "organization_email_same")
  const token = newToken()
  const tokenHash = await sha256Hex(token)
  let id: string
  try {
    id = await rpc<string>("submit_access_request", {
      p_organization: f.organization, p_contact_name: f.contactName, p_job_title: f.jobTitle, p_email: f.email,
      p_phone: f.phone, p_approx_users: f.approxUsers, p_message: f.message, p_token_hash: tokenHash,
      p_organization_email: f.organizationEmail, p_organization_location: f.organizationLocation,
      p_organization_building_number: f.organizationBuildingNumber, p_organization_street_name: f.organizationStreetName,
      p_organization_district: f.organizationDistrict, p_organization_city: f.organizationCity,
      p_organization_postal_code: f.organizationPostalCode,
      p_organization_maps_url: f.organizationMapsUrl, p_organization_website: f.organizationWebsite,
      p_organization_description: f.organizationDescription,
    })
  } catch (e) {
    // One request per organization name and one per email address, whatever its status.
    if (e instanceof DbError && e.message === "organization_taken") return fail(409, "organization_taken")
    if (e instanceof DbError && e.message === "email_taken") return fail(409, "email_taken")
    // 20261206130000: the email already belongs to an account (any organization, deactivated included).
    if (e instanceof DbError && e.message === "email_registered") return fail(409, "email_registered")
    // 20261207120000: the database checks the two emails again.
    if (e instanceof DbError && e.message === "organization_email_same") return fail(400, "organization_email_same")
    // The database checks the organization's details again (validateForm checked them first).
    if (e instanceof DbError && e.message === "invalid_organization_details") return fail(400, "invalid")
    console.error("access-requests: submit failed:", e instanceof Error ? e.message : e)
    return fail(500, "failed")
  }
  const site = env("SITE_URL", "https://www.tryhawkim.com").replace(/\/$/, "")
  const reviewUrl = `${site}/review-request?id=${id}&token=${token}`
  try {
    await sendEmail(env("REQUESTS_TO", "requests@tryhawkim.com"), `Hawkim request: ${f.organization}`, renderEmail({
      subject: `Hawkim request: ${f.organization}`,
      heading: "New request for Hawkim",
      intro: `Hello Hawkim team,<br><br>We would like to request Hawkim for our organization.${detailsTable(f)}`,
      button: "Review request",
      note: "Accepting creates the contact person’s account as the organization’s Super Admin and emails them a link to set their password. The review link works for 14 days.",
    }, reviewUrl))
  } catch (e) {
    console.error(`access-requests: team email for ${id} failed:`, e instanceof Error ? e.message : e)
    // The team never got it: delete the request (20261208120000), so the same organization and email can send
    // it again. If the delete fails too, the request stays (as before); the answer is the same.
    try {
      const deleted = await rpc<boolean>("delete_unsent_access_request", { p_id: id, p_token_hash: tokenHash })
      if (!deleted) console.error(`access-requests: unsent request ${id} was not deleted (no longer pending)`)
    } catch (d) {
      console.error(`access-requests: deleting unsent request ${id} failed:`, d instanceof Error ? d.message : d)
    }
    return fail(502, "email_failed")
  }
  try {
    await sendEmail(f.email, "We received your Hawkim request", renderEmail({
      subject: "We received your Hawkim request",
      heading: "Thank you for your request",
      intro: `Hello ${esc(f.contactName)},<br><br>We received your request to use Hawkim for <strong>${esc(f.organization)}</strong>. Our team will review it and reply to this email address.`,
      note: "If you didn’t request Hawkim, you can ignore this email.",
    }, null))
  } catch (e) {
    // The team already has the request: it stays.
    console.error(`access-requests: confirmation for ${id} failed:`, e instanceof Error ? e.message : e)
  }
  console.log(`access-requests: request ${id} submitted`)
  return json(200, { ok: true })
}

async function load(input: Record<string, unknown>): Promise<{ request: StoredRequest; hash: string } | Response> {
  const id = String(input.id ?? ""), token = String(input.token ?? "")
  if (!UUID.test(id) || !TOKEN.test(token)) return fail(404, "not_found")
  const hash = await sha256Hex(token)
  const rows = await rpc<StoredRequest[]>("get_access_request", { p_id: id, p_token_hash: hash })
  if (!rows.length) return fail(404, "not_found")
  return { request: rows[0], hash }
}

function publicView(r: StoredRequest) {
  return {
    organization: r.organization, contactName: r.contact_name, jobTitle: r.job_title, email: r.email, phone: r.phone,
    approxUsers: r.approx_users, message: r.message, status: r.status, createdAt: r.created_at, decidedAt: r.decided_at,
    expired: r.expired, accountExists: r.account_exists,
    organizationEmail: r.organization_email, organizationAddress: r.organization_address,
    organizationMapsUrl: r.organization_maps_url, organizationWebsite: r.organization_website,
    organizationDescription: r.organization_description,
    organizationBuildingNumber: r.organization_building_number, organizationStreetName: r.organization_street_name,
    organizationDistrict: r.organization_district, organizationCity: r.organization_city,
    organizationPostalCode: r.organization_postal_code,
  }
}

async function view(input: Record<string, unknown>): Promise<Response> {
  const loaded = await load(input)
  if (loaded instanceof Response) return loaded
  return json(200, { request: publicView(loaded.request) })
}

function undecidable(r: StoredRequest): Response | undefined {
  if (r.status !== "pending") return fail(409, "already_decided", { status: r.status })
  if (r.expired) return fail(410, "expired")
  return undefined
}

async function accept(input: Record<string, unknown>): Promise<Response> {
  const loaded = await load(input)
  if (loaded instanceof Response) return loaded
  const { request: r, hash } = loaded
  const blocked = undecidable(r)
  if (blocked) return blocked
  if (r.account_exists) return fail(409, "email_in_use")
  // Each accepted request creates its own organization (20261117130000), so there is no "already onboarded"
  // refusal any more: accept_access_request creates it with its departments and its Super Admin.
  // Not when an organization already uses Hawkim under this name (20261209130000): checked before the account is
  // created, so a refusal leaves no account behind; accept_access_request checks it again.
  try {
    if (await rpc<boolean>("organization_name_taken", { p_name: r.organization }) === true) return fail(409, "organization_taken")
  } catch (e) {
    console.error(`access-requests: organization name check for ${r.id} failed:`, e instanceof Error ? e.message : e)
    return fail(500, "failed")
  }

  const site = env("SITE_URL", "https://www.tryhawkim.com").replace(/\/$/, "")
  let link: LinkResult
  try {
    link = await accountLink(r.email, { full_name: r.contact_name, organization: r.organization }, `${site}/reset-password`)
  } catch (e) {
    console.error(`access-requests: account for ${r.id} failed:`, e instanceof Error ? e.message : e)
    return fail(502, "account_failed")
  }
  try {
    await rpc("accept_access_request", { p_id: r.id, p_token_hash: hash, p_user_id: link.id, p_department: env("ADMIN_DEPARTMENT", "information-technology") })
  } catch (e) {
    const code = e instanceof DbError ? e.message : "failed"
    console.error(`access-requests: accept ${r.id} failed:`, code)
    if (code === "email_in_use") return fail(409, "email_in_use")
    if (code === "organization_taken") return fail(409, "organization_taken")
    if (code === "invalid_organization_details") return fail(400, "invalid")
    if (code === "request_already_decided") return fail(409, "already_decided")
    if (code === "review_link_expired") return fail(410, "expired")
    return fail(500, "failed")
  }
  let emailSent = true
  try {
    await sendEmail(r.email, "Your Hawkim account is ready", renderEmail({
      subject: "Your Hawkim account is ready",
      heading: "Welcome to Hawkim",
      intro: `Hello ${esc(r.contact_name)},<br><br>Your request to use Hawkim for <strong>${esc(r.organization)}</strong> was accepted. You are the organization’s <strong>Super Admin</strong>: set your password to sign in, then invite your colleagues.`,
      button: "Set your password",
      note: `Sign in with this email address (${esc(r.email)}). If the link has expired, use “Forgot password?” on the sign-in page.`,
    }, link.action_link))
  } catch (e) {
    emailSent = false
    console.error(`access-requests: welcome email for ${r.id} failed:`, e instanceof Error ? e.message : e)
  }
  console.log(`access-requests: request ${r.id} accepted`)
  return json(200, { ok: true, emailSent })
}

async function reject(input: Record<string, unknown>): Promise<Response> {
  const loaded = await load(input)
  if (loaded instanceof Response) return loaded
  const { request: r, hash } = loaded
  const blocked = undecidable(r)
  if (blocked) return blocked
  try {
    await rpc("reject_access_request", { p_id: r.id, p_token_hash: hash })
  } catch (e) {
    const code = e instanceof DbError ? e.message : "failed"
    if (code === "request_already_decided") return fail(409, "already_decided")
    if (code === "review_link_expired") return fail(410, "expired")
    return fail(500, "failed")
  }
  try {
    await sendEmail(r.email, "About your Hawkim request", renderEmail({
      subject: "About your Hawkim request",
      heading: "About your Hawkim request",
      intro: `Hello ${esc(r.contact_name)},<br><br>Thank you for your interest in Hawkim. We are not able to set up Hawkim for <strong>${esc(r.organization)}</strong> at this time.`,
      note: "You are welcome to contact us again in the future.",
    }, null))
  } catch (e) {
    console.error(`access-requests: rejection email for ${r.id} failed:`, e instanceof Error ? e.message : e)
  }
  console.log(`access-requests: request ${r.id} rejected`)
  return json(200, { ok: true })
}

export async function handle(req: Request): Promise<Response> {
  if (req.method === "OPTIONS") return new Response("ok", { headers: CORS })
  if (req.method !== "POST") return fail(405, "method_not_allowed")
  if (!env("SUPABASE_URL") || !(env("HAWKIM_SECRET_KEY") || env("SUPABASE_SERVICE_ROLE_KEY")) || !env("SNDR_API_KEY")) {
    return fail(500, "not_configured")
  }
  let input: Record<string, unknown>
  try {
    input = await req.json()
  } catch {
    return fail(400, "invalid")
  }
  try {
    switch (input?.action) {
      case "submit": return await submit(input)
      case "view": return await view(input)
      case "accept": return await accept(input)
      case "reject": return await reject(input)
      default: return fail(400, "invalid")
    }
  } catch (e) {
    console.error("access-requests: unexpected error:", e instanceof Error ? e.message : e)
    return fail(500, "failed")
  }
}

if (import.meta.main) Deno.serve(handle)
