-- Request Hawkim: the organization name must not belong to an organization that already uses Hawkim (PBI 1).
--
-- Before: submit_access_request refused 'organization_taken' only when another ACCESS REQUEST had the name, and
-- accept_access_request didn't check it at all. An organization created without a request (MedCare) was never
-- compared, so a request named "medcare" was accepted.
--
-- Now:
--   0. The live bodies of submit_access_request and accept_access_request are compared (whitespace aside) with their
--      latest migrations, 20261207120000_organization_email_different.sql and 20261206130000_email_registered.sql.
--      If either differs, the migration stops before changing anything.
--   1. organization_name_key(name): the name as compared, as submit_access_request already compares requests:
--      trimmed, lower case, runs of spaces as one. organization_name_taken(name): an organization in
--      public.organizations has it. service_role only (the access-requests Edge Function checks it before creating
--      the account).
--   2. submit_access_request: also refuses 'organization_taken' (P0001) when an organization has the name, right
--      after the existing check on requests. The rest is 20261207120000's.
--   3. accept_access_request: refuses 'organization_taken' (P0001) when an organization has the name by the time the
--      request is accepted, under a lock on the name. The rest is 20261206130000's.
-- Same signatures, owners, grants, SECURITY DEFINER and search_path. No table change, no row change (MedCare and the
-- accepted "medcare" request stay as they are).
-- Apply this BEFORE redeploying access-requests: the new function calls organization_name_taken.
-- Undo: supabase/scripts/rollback_organization_name_taken.sql

begin;

-- ---------- 0. The live functions are the ones this migration was written from ----------
do $guard$
declare
  v_submit text;
  v_accept text;
begin
  select md5(btrim(regexp_replace(p.prosrc, '[[:space:]]+', ' ', 'g'))) into v_submit from pg_catalog.pg_proc p
  where p.oid = 'public.submit_access_request(text, text, text, text, text, integer, text, text, text, text, text, text, text)'::regprocedure;
  select md5(btrim(regexp_replace(p.prosrc, '[[:space:]]+', ' ', 'g'))) into v_accept from pg_catalog.pg_proc p
  where p.oid = 'public.accept_access_request(uuid, text, uuid, text)'::regprocedure;
  if v_submit is distinct from 'cf5e368ced7869162f9e52f5cd4d8c2b' then
    raise exception '20261209130000: the live submit_access_request differs from 20261207120000_organization_email_different.sql (md5 %); nothing was changed. Compare them by hand.', v_submit;
  end if;
  if v_accept is distinct from 'a0db9b6151021fe853c25f6e093ba31d' then
    raise exception '20261209130000: the live accept_access_request differs from 20261206130000_email_registered.sql (md5 %); nothing was changed. Compare them by hand.', v_accept;
  end if;
end;
$guard$;

-- ---------- 1. The organization name as compared, and whether an organization has it ----------
create function public.organization_name_key(p_name text) returns text
language sql
immutable
set search_path = ''
as $$
  select pg_catalog.lower(pg_catalog.regexp_replace(pg_catalog.btrim(coalesce(p_name, ''), ' '), '\s+', ' ', 'g'));
$$;

create function public.organization_name_taken(p_name text) returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1 from public.organizations o
    where public.organization_name_key(o.name) = public.organization_name_key(p_name)
  );
$$;

alter function public.organization_name_key(text) owner to postgres;
alter function public.organization_name_taken(text) owner to postgres;
revoke execute on function public.organization_name_key(text) from public, anon, authenticated;
revoke execute on function public.organization_name_taken(text) from public, anon, authenticated;
grant execute on function public.organization_name_taken(text) to service_role;

-- ---------- 2. submit_access_request ----------
-- The body of 20261207120000_organization_email_different.sql with the organization check added.
create or replace function public.submit_access_request(
  p_organization text, p_contact_name text, p_job_title text, p_email text, p_phone text,
  p_approx_users integer, p_message text, p_token_hash text,
  p_organization_email text, p_organization_address text, p_organization_maps_url text,
  p_organization_website text, p_organization_description text
) returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  normalized text := lower(trim(p_email));
  -- The organization name as compared: lower case, trimmed, inner spaces collapsed (as in the indexes).
  organization_key text := lower(regexp_replace(trim(p_organization), '\s+', ' ', 'g'));
  v_email text := nullif(pg_catalog.btrim(coalesce(p_organization_email, '')), '');
  v_address text := nullif(pg_catalog.btrim(coalesce(p_organization_address, '')), '');
  v_maps_url text := nullif(pg_catalog.btrim(coalesce(p_organization_maps_url, '')), '');
  v_website text := nullif(pg_catalog.btrim(coalesce(p_organization_website, '')), '');
  v_description text := nullif(pg_catalog.btrim(coalesce(p_organization_description, '')), '');
  url_pattern constant text := '^https://[^[:space:]/?#]+[.][^[:space:]]*$';
  new_id uuid;
  violated text;
begin
  -- The organization's details, with the Organization Profile's rules (save_organization_profile).
  if v_email is null or pg_catalog.char_length(v_email) > 254
     or v_email !~ '^[^[:space:]@]+@[^[:space:]@]+[.][^[:space:]@]+$' then
    raise exception 'invalid_organization_details' using errcode = 'P0001', hint = 'organization-email';
  end if;
  -- PBI 1: the organization email must be different from the contact person's email, ignoring case and spaces
  -- (20261207120000).
  if lower(v_email) = normalized then
    raise exception 'organization_email_same' using errcode = 'P0001', hint = 'organization-email';
  end if;
  if v_description is null or pg_catalog.char_length(v_description) > 1000 then
    raise exception 'invalid_organization_details' using errcode = 'P0001', hint = 'organization-description';
  end if;
  if v_address is null and v_maps_url is null then
    raise exception 'invalid_organization_details' using errcode = 'P0001', hint = 'organization-address-or-maps-url';
  end if;
  if v_address is not null and (pg_catalog.char_length(v_address) > 300 or v_address ~ '[[:cntrl:]]') then
    raise exception 'invalid_organization_details' using errcode = 'P0001', hint = 'organization-address';
  end if;
  if v_maps_url is not null and (pg_catalog.char_length(v_maps_url) > 2048 or not public.is_google_maps_link(v_maps_url)) then
    raise exception 'invalid_organization_details' using errcode = 'P0001', hint = 'organization-maps-url';
  end if;
  if v_website is not null and (pg_catalog.char_length(v_website) > 2048 or v_website !~* url_pattern) then
    raise exception 'invalid_organization_details' using errcode = 'P0001', hint = 'organization-website';
  end if;

  -- One request per organization name, whatever its status.
  if exists (
    select 1 from public.access_requests r
    where lower(regexp_replace(trim(r.organization), '\s+', ' ', 'g')) = organization_key
  ) then
    raise exception 'organization_taken' using errcode = 'P0001';
  end if;
  -- 20261209130000: nor the name of an organization that already uses Hawkim (also one created without a request),
  -- compared the same way.
  if public.organization_name_taken(p_organization) then
    raise exception 'organization_taken' using errcode = 'P0001';
  end if;

  -- An email that already belongs to an account, in any organization and whatever its status (deactivated
  -- included), can't request a new organization.
  if public.email_registered(p_email) then
    raise exception 'email_registered' using errcode = 'P0001';
  end if;

  -- One request per email address, whatever its status.
  if exists (select 1 from public.access_requests r where lower(trim(r.email)) = normalized) then
    raise exception 'email_taken' using errcode = 'P0001';
  end if;

  begin
    insert into public.access_requests
      (organization, contact_name, job_title, email, phone, approx_users, message, review_token_hash, review_expires_at,
       organization_email, organization_address, organization_maps_url, organization_website, organization_description)
    values
      (trim(p_organization), trim(p_contact_name), nullif(trim(coalesce(p_job_title, '')), ''), normalized, p_phone, p_approx_users,
       trim(coalesce(p_message, '')), p_token_hash, now() + interval '14 days',
       v_email, v_address, v_maps_url, v_website, v_description)
    returning id into new_id;
  exception when unique_violation then
    -- Another request with the same organization or email was stored at the same moment.
    get stacked diagnostics violated = constraint_name;
    if violated in ('access_requests_organization_once', 'access_requests_organization_unique') then
      raise exception 'organization_taken' using errcode = 'P0001';
    end if;
    if violated = 'access_requests_email_once' then
      raise exception 'email_taken' using errcode = 'P0001';
    end if;
    raise;
  end;
  return new_id;
end;
$$;

-- ---------- 3. accept_access_request ----------
-- The body of 20261206130000_email_registered.sql with the organization check added.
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

  -- One account belongs to one organization: an account that has a profile anywhere (deactivated included)
  -- can't start another, and an email whose request was already accepted can't start a second one. Emails
  -- compared ignoring case and surrounding spaces, as in submit_access_request.
  if public.email_registered(request.email)
     or exists (select 1 from public.profiles p where p.id = p_user_id)
     or exists (select 1 from public.access_requests r
                where r.id <> request.id and r.status = 'accepted' and pg_catalog.lower(pg_catalog.btrim(r.email)) = email_key) then
    raise exception 'email_in_use' using errcode = 'P0001';
  end if;

  v_name := pg_catalog.left(pg_catalog.btrim(pg_catalog.regexp_replace(coalesce(request.organization, ''), '[[:cntrl:]]+', ' ', 'g')), 200);
  if v_name = '' then
    raise exception 'invalid_organization_details' using errcode = 'P0001';
  end if;
  -- 20261209130000: not the name of an organization that already uses Hawkim (created since the request was sent,
  -- or without a request), compared as in submit_access_request. Two accepts of the same name wait for each other.
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtext('organization_name:' || public.organization_name_key(v_name)));
  if public.organization_name_taken(v_name) then
    raise exception 'organization_taken' using errcode = 'P0001';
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

notify pgrst, 'reload schema';

commit;
