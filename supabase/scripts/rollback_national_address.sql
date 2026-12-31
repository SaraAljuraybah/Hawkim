-- Undo 20261230120000_national_address.sql:
--   submit_access_request (13 arguments) as in 20261209130000_organization_name_taken.sql, and the 18-argument one
--   dropped; save_organization_profile (6 arguments) as in 20261206140000_google_maps_link.sql, and the 11-argument
--   one dropped; accept_access_request as in 20261209130000; get_organization_profile as in
--   20261116140000_organization_settings_per_organization.sql; get_access_request dropped and created again as in
--   20261206130000_email_registered.sql (owner postgres, service_role only); the two helpers dropped.
--   The ten National address columns are dropped: any National address saved since is LOST (copy it first if it
--   must be kept). The old address columns were never changed, so they need nothing.
-- Redeploy the previous access-requests Edge Function and the previous website first: the new ones call the
-- 18-argument submit_access_request and the 11-argument save_organization_profile, which this drops.

begin;

-- ---------- submit_access_request: the 13-argument body back; the 18-argument one dropped ----------
drop function public.submit_access_request(text, text, text, text, text, integer, text, text, text, text, text, text, text, text, text, text, text, text);

-- The body of 20261209130000_organization_name_taken.sql.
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

-- ---------- accept_access_request: as in 20261209130000_organization_name_taken.sql ----------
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

-- ---------- get_access_request: as in 20261206130000_email_registered.sql ----------
drop function public.get_access_request(uuid, text);
create function public.get_access_request(p_id uuid, p_token_hash text)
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
         (public.email_registered(r.email)
          or exists (select 1 from public.access_requests o
                     where o.id <> r.id and o.status = 'accepted'
                       and pg_catalog.lower(pg_catalog.btrim(o.email)) = pg_catalog.lower(pg_catalog.btrim(r.email)))) as account_exists,
         r.organization_email, r.organization_address, r.organization_maps_url,
         r.organization_website, r.organization_description
  from public.access_requests r
  where r.id = p_id and r.review_token_hash = p_token_hash;
$$;
alter function public.get_access_request(uuid, text) owner to postgres;
revoke all on function public.get_access_request(uuid, text) from public, anon, authenticated;
grant execute on function public.get_access_request(uuid, text) to service_role;

-- ---------- get_organization_profile: as in 20261116140000_organization_settings_per_organization.sql ----------
create or replace function public.get_organization_profile() returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare org public.organizations;
begin
  if not public.can_manage_organization() then
    raise exception 'Administrator required' using errcode = '42501';
  end if;
  select * into org from public.organizations o where o.id = public.current_organization_id();
  if not found then return null; end if;
  return jsonb_build_object(
    'name', org.name, 'email', org.email, 'description', org.description,
    'address', org.address, 'mapsUrl', org.maps_url, 'website', org.website,
    'updatedAt', org.updated_at);
end;
$$;

-- ---------- save_organization_profile: the 6-argument body back; the 11-argument one dropped ----------
drop function public.save_organization_profile(text, text, text, text, text, text, text, text, text, text, text);

-- The body of 20261206140000_google_maps_link.sql.
create or replace function public.save_organization_profile(
  p_name text, p_email text, p_description text, p_address text, p_maps_url text, p_website text
) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_name text := pg_catalog.btrim(coalesce(p_name, ''));
  v_email text := pg_catalog.btrim(coalesce(p_email, ''));
  v_description text := pg_catalog.btrim(coalesce(p_description, ''));
  v_address text := nullif(pg_catalog.btrim(coalesce(p_address, '')), '');
  v_maps_url text := nullif(pg_catalog.btrim(coalesce(p_maps_url, '')), '');
  v_website text := nullif(pg_catalog.btrim(coalesce(p_website, '')), '');
  url_pattern constant text := '^https://[^[:space:]/?#]+[.][^[:space:]]*$';
  before public.organizations;
  changed text[];
begin
  if not public.is_super_admin() then
    raise exception 'Only the Super Admin can change the organization profile'
      using errcode = '42501', hint = 'super-admin-required';
  end if;
  if pg_catalog.char_length(v_name) not between 1 and 200 or v_name ~ '[[:cntrl:]]' then
    raise exception 'Invalid organization name' using errcode = '22023', hint = 'name';
  end if;
  if pg_catalog.char_length(v_email) not between 1 and 254 or v_email !~ '^[^[:space:]@]+@[^[:space:]@]+[.][^[:space:]@]+$' then
    raise exception 'Invalid organization email' using errcode = '22023', hint = 'email';
  end if;
  if pg_catalog.char_length(v_description) not between 1 and 1000 then
    raise exception 'Invalid description' using errcode = '22023', hint = 'description';
  end if;
  if v_address is null and v_maps_url is null then
    raise exception 'An address or a Google Maps link is required' using errcode = '22023', hint = 'address-or-maps-url';
  end if;
  if v_address is not null and (pg_catalog.char_length(v_address) > 300 or v_address ~ '[[:cntrl:]]') then
    raise exception 'Invalid address' using errcode = '22023', hint = 'address';
  end if;
  if v_maps_url is not null and (pg_catalog.char_length(v_maps_url) > 2048 or not public.is_google_maps_link(v_maps_url)) then
    raise exception 'Invalid Google Maps link' using errcode = '22023', hint = 'maps-url';
  end if;
  if v_website is not null and (pg_catalog.char_length(v_website) > 2048 or v_website !~* url_pattern) then
    raise exception 'Invalid website' using errcode = '22023', hint = 'website';
  end if;

  select * into before from public.organizations o where o.id = public.current_organization_id() for update;
  changed := pg_catalog.array_remove(array[
    case when v_name is distinct from before.name then 'name' end,
    case when v_email is distinct from before.email then 'email' end,
    case when v_description is distinct from before.description then 'description' end,
    case when v_address is distinct from before.address then 'address' end,
    case when v_maps_url is distinct from before.maps_url then 'mapsUrl' end,
    case when v_website is distinct from before.website then 'website' end
  ], null);

  update public.organizations o set
    name = v_name, email = v_email, description = v_description, address = v_address,
    maps_url = v_maps_url, website = v_website, updated_at = pg_catalog.now(), updated_by = (select auth.uid())
  where o.id = before.id;

  insert into public.organization_management_audit (actor_id, action, entity_id, details)
  values ((select auth.uid()), 'save-organization-profile', 'organization', jsonb_build_object('fields', to_jsonb(changed)));

  return public.get_organization_profile();
end;
$$;

-- ---------- The helpers and the columns ----------
drop function public.national_address_problem(text, text, text, text, text);
drop function public.national_address_digits(text);

comment on column public.organizations.address is null;
comment on column public.access_requests.organization_address is null;

alter table public.organizations
  drop column building_number, drop column street_name, drop column district, drop column city, drop column postal_code;
alter table public.access_requests
  drop column organization_building_number, drop column organization_street_name, drop column organization_district,
  drop column organization_city, drop column organization_postal_code;

notify pgrst, 'reload schema';

commit;
