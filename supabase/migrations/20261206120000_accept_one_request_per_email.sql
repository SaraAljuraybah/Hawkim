-- Accepting a request: one organization per email address (PBI 1).
--
-- Before: accept_access_request() refused (email_in_use) only when an active profile had exactly the
-- request's email (case-sensitive) or the account already had a profile. It never looked at other
-- requests, so a second request with the same email could be accepted, for example after the first
-- organization's Super Admin profile was deleted, or when the stored emails differed only in case or
-- surrounding spaces.
--
-- Now:
--   1. accept_access_request: also refuses (email_in_use) when another request with the same email is
--      already accepted. Emails are compared ignoring case and surrounding spaces, in that check and in
--      the active-profile check, as submit_access_request does. A transaction lock on the email makes two
--      accepts at the same moment wait for each other. The rest of the body is
--      20261124120000_departments_always_in_a_division.sql's.
--   2. get_access_request: account_exists uses the same two checks, so the review page shows the refusal
--      and its Accept button stays disabled before any account link is made.
-- Gmail-style variants (+tag, dots) stay different emails.
--
-- Same signatures, owners, grants, SECURITY DEFINER and search_path. No table or row changes. The
-- access-requests Edge Function already maps email_in_use (409): nothing to redeploy.
-- Undo: supabase/scripts/rollback_accept_one_request_per_email.sql

begin;

-- ---------- 1. accept_access_request ----------
create or replace function public.accept_access_request(p_id uuid, p_token_hash text, p_user_id uuid, p_department text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  request public.access_requests;
  words text[];
  initials text;
  v_name text;
  v_organization uuid;
  v_safety_division text := 'division-' || gen_random_uuid()::text;
  v_quality_division text := 'division-' || gen_random_uuid()::text;
  email_key text;
begin
  -- p_department: sent by older Edge Functions; unused (an Admin has no department).
  request := public.lock_pending_access_request(p_id, p_token_hash);
  email_key := pg_catalog.lower(pg_catalog.btrim(request.email));

  -- One email starts one organization. Two accepts of requests with the same email wait for each other here,
  -- so they can't both pass the checks below.
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtext('access_request_email:' || email_key));

  -- One account belongs to one organization: an account that has a profile anywhere can't start another,
  -- and an email whose request was already accepted can't start a second one. Emails compared ignoring
  -- case and surrounding spaces, as in submit_access_request.
  if exists (select 1 from public.profiles p where pg_catalog.lower(pg_catalog.btrim(p.email)) = email_key and p.deleted_at is null)
     or exists (select 1 from public.profiles p where p.id = p_user_id)
     or exists (select 1 from public.access_requests r
                where r.id <> request.id and r.status = 'accepted' and pg_catalog.lower(pg_catalog.btrim(r.email)) = email_key) then
    raise exception 'email_in_use' using errcode = 'P0001';
  end if;

  v_name := pg_catalog.left(pg_catalog.btrim(pg_catalog.regexp_replace(coalesce(request.organization, ''), '[[:cntrl:]]+', ' ', 'g')), 200);
  if v_name = '' then
    raise exception 'invalid_organization_details' using errcode = 'P0001';
  end if;

  insert into public.organizations (name, access_request_id) values (v_name, request.id) returning id into v_organization;
  perform public.lock_organization_changes(v_organization);

  -- The Organization Profile from the request. In its own block: a value the profile refuses is left empty,
  -- and the request is still accepted.
  begin
    update public.organizations o set
      email = request.organization_email, description = request.organization_description,
      address = request.organization_address, maps_url = request.organization_maps_url,
      website = request.organization_website, updated_at = pg_catalog.now()
    where o.id = v_organization;
  exception when integrity_constraint_violation or data_exception then
    raise notice 'accept_access_request: the organization details of request % were not copied (%)', request.id, sqlerrm;
  end;

  -- Its two default divisions (20261124120000): ordinary divisions, with MedCare's descriptions and no email (the
  -- organization's own).
  insert into public.divisions (id, name, description, organization_id) values
    (v_safety_division, 'Regulatory and Drug Safety', 'Regulatory Affairs and Drug Safety Division', v_organization),
    (v_quality_division, 'Quality and Compliance', 'Governance, Quality Assurance and Compliance Division', v_organization);

  -- Its two default departments (20261120120000: protected, marked with their system keys), one in each default
  -- division, and no regulatory guideline: the organization starts with none, and an Admin adds its own.
  insert into public.departments (id, name, initials, description, is_quality, requires_compliance_check, organization_id, system_key, division_id) values
    ('department-' || gen_random_uuid()::text, 'Pharmacovigilance', 'PV', '', false, true, v_organization, 'pharmacovigilance', v_safety_division),
    ('department-' || gen_random_uuid()::text, 'Quality Assurance', 'QA', '', true, false, v_organization, 'quality-assurance', v_quality_division);

  -- The applicant: an Admin, with no department and no position (as in 20261112140000).
  words := regexp_split_to_array(request.contact_name, '\s+');
  initials := upper(case
    when array_length(words, 1) >= 2 then left(words[1], 1) || left(words[array_length(words, 1)], 1)
    else left(words[1], 2)
  end);
  insert into public.profiles (id, full_name, email, initials, department_id, phone, "position", organization_id)
  values (p_user_id, request.contact_name, request.email, initials, null, request.phone, null, v_organization);
  insert into public.user_roles (user_id, role) values (p_user_id, 'admin');

  -- The organization's Super Admin.
  update public.organizations o set super_admin_id = p_user_id, super_admin_assigned_at = now() where o.id = v_organization;

  update public.access_requests r
  set status = 'accepted', user_id = p_user_id, decided_at = now(), organization_id = v_organization
  where r.id = request.id;
end;
$$;

-- ---------- 2. get_access_request ----------

create or replace function public.get_access_request(p_id uuid, p_token_hash text)
returns table (
  id uuid, organization text, contact_name text, job_title text, email text, phone text,
  approx_users integer, message text, status public.access_request_status, created_at timestamptz,
  decided_at timestamptz, expired boolean, account_exists boolean,
  organization_email text, organization_address text, organization_maps_url text,
  organization_website text, organization_description text
)
language sql
stable
security definer
set search_path = ''
as $$
  select r.id, r.organization, r.contact_name, r.job_title, r.email, r.phone, r.approx_users, r.message,
         r.status, r.created_at, r.decided_at,
         r.review_expires_at < now() as expired,
         (exists (select 1 from public.profiles p
                  where pg_catalog.lower(pg_catalog.btrim(p.email)) = pg_catalog.lower(pg_catalog.btrim(r.email)) and p.deleted_at is null)
          or exists (select 1 from public.access_requests o
                     where o.id <> r.id and o.status = 'accepted'
                       and pg_catalog.lower(pg_catalog.btrim(o.email)) = pg_catalog.lower(pg_catalog.btrim(r.email)))) as account_exists,
         r.organization_email, r.organization_address, r.organization_maps_url,
         r.organization_website, r.organization_description
  from public.access_requests r
  where r.id = p_id and r.review_token_hash = p_token_hash;
$$;

commit;
