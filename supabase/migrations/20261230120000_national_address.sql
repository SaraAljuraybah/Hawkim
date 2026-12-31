-- The organization's National address: five separate fields instead of one address (Request Hawkim and the
-- Organization Profile).
--
-- Before: one free-text address (organizations.address, access_requests.organization_address) and a Google Maps
-- link, at least one of the two required ("an address, a Google Maps link, or both").
--
-- Now:
--   0. The live bodies of submit_access_request, accept_access_request, get_access_request,
--      save_organization_profile and get_organization_profile are compared (whitespace aside) with the ones this
--      file was written from (20261209130000, 20261209130000, 20261206130000, 20261206140000, 20261116140000). If any
--      differs, the migration stops before changing anything.
--   1. New nullable columns, the National address:
--        organizations:    building_number, street_name, district, city, postal_code
--        access_requests:  organization_building_number, organization_street_name, organization_district,
--                          organization_city, organization_postal_code
--      Building number: exactly 4 digits (0-9). Postal code: exactly 5 digits. Street name, District, City: trimmed,
--      1 to 100 characters, on one line (Arabic or English). Nullable, so every existing row stays valid: "required"
--      is enforced by the functions below, for every new request and every new save.
--      The old address columns, their values and their checks are unchanged. Nothing is split, copied or deleted.
--   2. national_address_digits(text): trimmed, with Arabic-Indic digits (U+0660..U+0669) turned into 0-9, as the
--      website does before checking. national_address_problem(...): the first of the five that is missing or
--      invalid ('building-number', 'street-name', 'district', 'city', 'postal-code'), or null. Internal.
--   3. submit_access_request, NEW signature (18 arguments: the location choice and the National address instead of
--      the address). p_organization_location says which one the requester chose: 'national' (the National address)
--      or 'maps' (a Google Maps link); anything else is refused (invalid_organization_details, hint
--      organization-location). Only the chosen one is checked, and it is required: the five National address fields
--      (hint organization-building-number, organization-street-name, organization-district, organization-city or
--      organization-postal-code), or the Google Maps link (same is_google_maps_link check, hint
--      organization-maps-url). The other one is stored empty (null), whatever was sent. Everything else is
--      20261209130000's. service_role only (the access-requests Edge Function).
--      The OLD 13-argument submit_access_request now refuses every call: 'refresh_required' (P0001, hint
--      refresh-required), "Please refresh the page and try again." (an Edge Function deployed before this one).
--   4. get_access_request also returns the five request fields (the old address too, for older requests). A
--      function's result columns can't change in place: it is dropped and created again in this transaction, with
--      the same owner, SECURITY DEFINER, search_path and grants (service_role only).
--   5. accept_access_request: also copies the five request fields into the new organization, in the same block as
--      the other profile values (a value the profile refuses leaves them empty; the request is still accepted). An
--      older request has none, so its organization starts without a National address, and its Super Admin fills it
--      in at the first save. Its old address is still copied, as before.
--   6. get_organization_profile also returns buildingNumber, streetName, district, city and postalCode. 'address'
--      stays: the website shows it as "Previous address" until the National address is saved.
--   7. save_organization_profile, NEW signature (11 arguments: the location choice and the National address instead
--      of the address). p_location: 'national' or 'maps' (anything else: 22023, hint location). Only the chosen one
--      is checked, and it is required: the five National address values (22023, hint building-number, street-name,
--      district, city or postal-code), or the Google Maps link (hint maps-url). The other one is cleared (null),
--      whatever was sent. The old address column is never read or written. The audit's changed fields name the
--      five. Super Admin only, as before; execute for authenticated only.
--      The OLD 6-argument save_organization_profile now refuses every call: 'Please refresh the page to save the
--      organization profile.' (P0001, hint refresh-required), for a tab opened before this release.
--
-- Apply this BEFORE redeploying access-requests (it calls the new submit_access_request) and before the website.
-- Undo: supabase/scripts/rollback_national_address.sql

begin;

-- ---------- 0. The live functions are the ones this migration was written from ----------
do $guard$
declare
  item record;
begin
  for item in
    select * from (values
      ('public.submit_access_request(text, text, text, text, text, integer, text, text, text, text, text, text, text)',
       'fe671e85daecb95a1da1b275ab4987bc', '20261209130000_organization_name_taken.sql'),
      ('public.accept_access_request(uuid, text, uuid, text)', '5ecb6b67853d7606953ad38cc6e709af', '20261209130000_organization_name_taken.sql'),
      ('public.get_access_request(uuid, text)', '170c1effd5753925a12fa18f1b68c2e7', '20261206130000_email_registered.sql'),
      ('public.save_organization_profile(text, text, text, text, text, text)', '05307be5201917e4b71bf04d5d6582a6',
       '20261206140000_google_maps_link.sql'),
      ('public.get_organization_profile()', 'fd5daa0fb05a3cfb9c6dd401270b3cdc', '20261116140000_organization_settings_per_organization.sql')
    ) v(fn, expected, source)
  loop
    if (select md5(btrim(regexp_replace(p.prosrc, '[[:space:]]+', ' ', 'g'))) from pg_catalog.pg_proc p
        where p.oid = item.fn::regprocedure) is distinct from item.expected then
      raise exception '20261230120000: the live % differs from %; nothing was changed. Compare them by hand.', item.fn, item.source;
    end if;
  end loop;
end;
$guard$;

-- ---------- 1. The National address columns ----------
alter table public.organizations
  add column building_number text check (building_number is null or building_number ~ '^[0-9]{4}$'),
  add column street_name text check (street_name is null or (
    street_name = pg_catalog.btrim(street_name) and pg_catalog.char_length(street_name) between 1 and 100 and street_name !~ '[[:cntrl:]]')),
  add column district text check (district is null or (
    district = pg_catalog.btrim(district) and pg_catalog.char_length(district) between 1 and 100 and district !~ '[[:cntrl:]]')),
  add column city text check (city is null or (
    city = pg_catalog.btrim(city) and pg_catalog.char_length(city) between 1 and 100 and city !~ '[[:cntrl:]]')),
  add column postal_code text check (postal_code is null or postal_code ~ '^[0-9]{5}$');

alter table public.access_requests
  add column organization_building_number text check (organization_building_number is null or organization_building_number ~ '^[0-9]{4}$'),
  add column organization_street_name text check (organization_street_name is null or (
    organization_street_name = pg_catalog.btrim(organization_street_name)
    and pg_catalog.char_length(organization_street_name) between 1 and 100 and organization_street_name !~ '[[:cntrl:]]')),
  add column organization_district text check (organization_district is null or (
    organization_district = pg_catalog.btrim(organization_district)
    and pg_catalog.char_length(organization_district) between 1 and 100 and organization_district !~ '[[:cntrl:]]')),
  add column organization_city text check (organization_city is null or (
    organization_city = pg_catalog.btrim(organization_city)
    and pg_catalog.char_length(organization_city) between 1 and 100 and organization_city !~ '[[:cntrl:]]')),
  add column organization_postal_code text check (organization_postal_code is null or organization_postal_code ~ '^[0-9]{5}$');

comment on column public.organizations.address is
  'The address as one text, from before the National address (20261230120000). Kept unchanged; never written since.';
comment on column public.access_requests.organization_address is
  'The address as one text, on requests sent before the National address (20261230120000). Kept unchanged.';

-- ---------- 2. Helpers (internal) ----------
-- Trimmed, with Arabic-Indic digits as 0-9 (the website converts the same way before checking).
create function public.national_address_digits(p_value text) returns text
language sql
immutable
set search_path = ''
as $$
  select pg_catalog.translate(pg_catalog.btrim(coalesce(p_value, '')), '٠١٢٣٤٥٦٧٨٩', '0123456789');
$$;

-- The first of the five that is missing or invalid, or null. The values as they will be saved (digits converted,
-- text trimmed).
create function public.national_address_problem(
  p_building_number text, p_street_name text, p_district text, p_city text, p_postal_code text
) returns text
language sql
immutable
set search_path = ''
as $$
  select case
    when coalesce(p_building_number, '') !~ '^[0-9]{4}$' then 'building-number'
    when pg_catalog.char_length(coalesce(p_street_name, '')) not between 1 and 100 or p_street_name ~ '[[:cntrl:]]' then 'street-name'
    when pg_catalog.char_length(coalesce(p_district, '')) not between 1 and 100 or p_district ~ '[[:cntrl:]]' then 'district'
    when pg_catalog.char_length(coalesce(p_city, '')) not between 1 and 100 or p_city ~ '[[:cntrl:]]' then 'city'
    when coalesce(p_postal_code, '') !~ '^[0-9]{5}$' then 'postal-code'
  end;
$$;

alter function public.national_address_digits(text) owner to postgres;
alter function public.national_address_problem(text, text, text, text, text) owner to postgres;
revoke all on function public.national_address_digits(text) from public, anon, authenticated, service_role;
revoke all on function public.national_address_problem(text, text, text, text, text) from public, anon, authenticated, service_role;

-- ---------- 3. submit_access_request ----------
-- The body of 20261209130000_organization_name_taken.sql with the National address instead of the address.
create function public.submit_access_request(
  p_organization text, p_contact_name text, p_job_title text, p_email text, p_phone text,
  p_approx_users integer, p_message text, p_token_hash text,
  p_organization_email text, p_organization_location text,
  p_organization_building_number text, p_organization_street_name text, p_organization_district text,
  p_organization_city text, p_organization_postal_code text,
  p_organization_maps_url text, p_organization_website text, p_organization_description text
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
  v_building_number text := public.national_address_digits(p_organization_building_number);
  v_street_name text := pg_catalog.btrim(coalesce(p_organization_street_name, ''));
  v_district text := pg_catalog.btrim(coalesce(p_organization_district, ''));
  v_city text := pg_catalog.btrim(coalesce(p_organization_city, ''));
  v_postal_code text := public.national_address_digits(p_organization_postal_code);
  v_maps_url text := nullif(pg_catalog.btrim(coalesce(p_organization_maps_url, '')), '');
  v_website text := nullif(pg_catalog.btrim(coalesce(p_organization_website, '')), '');
  v_description text := nullif(pg_catalog.btrim(coalesce(p_organization_description, '')), '');
  url_pattern constant text := '^https://[^[:space:]/?#]+[.][^[:space:]]*$';
  problem text;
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
  -- 20261230120000: the location, one of two. The National address (all five required) or a Google Maps link
  -- (required); the other one is stored empty, whatever was sent.
  if p_organization_location = 'national' then
    problem := public.national_address_problem(v_building_number, v_street_name, v_district, v_city, v_postal_code);
    if problem is not null then
      raise exception 'invalid_organization_details' using errcode = 'P0001', hint = 'organization-' || problem;
    end if;
    v_maps_url := null;
  elsif p_organization_location = 'maps' then
    if v_maps_url is null or pg_catalog.char_length(v_maps_url) > 2048 or not public.is_google_maps_link(v_maps_url) then
      raise exception 'invalid_organization_details' using errcode = 'P0001', hint = 'organization-maps-url';
    end if;
    v_building_number := null; v_street_name := null; v_district := null; v_city := null; v_postal_code := null;
  else
    raise exception 'invalid_organization_details' using errcode = 'P0001', hint = 'organization-location';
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
       organization_email, organization_building_number, organization_street_name, organization_district,
       organization_city, organization_postal_code, organization_maps_url, organization_website, organization_description)
    values
      (trim(p_organization), trim(p_contact_name), nullif(trim(coalesce(p_job_title, '')), ''), normalized, p_phone, p_approx_users,
       trim(coalesce(p_message, '')), p_token_hash, now() + interval '14 days',
       v_email, v_building_number, v_street_name, v_district, v_city, v_postal_code, v_maps_url, v_website, v_description)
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

alter function public.submit_access_request(text, text, text, text, text, integer, text, text, text, text, text, text, text, text, text, text, text, text)
  owner to postgres;
revoke all on function public.submit_access_request(text, text, text, text, text, integer, text, text, text, text, text, text, text, text, text, text, text, text)
  from public, anon, authenticated;
grant execute on function public.submit_access_request(text, text, text, text, text, integer, text, text, text, text, text, text, text, text, text, text, text, text)
  to service_role;

-- The old signature (an access-requests Edge Function deployed before this migration): refused. Same grants.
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
begin
  raise exception 'refresh_required' using errcode = 'P0001', hint = 'refresh-required',
    detail = 'Please refresh the page and try again.';
end;
$$;

-- ---------- 4. get_access_request: also the National address ----------
-- The body of 20261206130000_email_registered.sql with the five columns added (the old address stays).
drop function public.get_access_request(uuid, text);
create function public.get_access_request(p_id uuid, p_token_hash text)
returns table (
  id uuid, organization text, contact_name text, job_title text, email text, phone text,
  approx_users integer, message text, status public.access_request_status, created_at timestamptz,
  decided_at timestamptz, expired boolean, account_exists boolean,
  organization_email text, organization_address text, organization_maps_url text,
  organization_website text, organization_description text,
  organization_building_number text, organization_street_name text, organization_district text,
  organization_city text, organization_postal_code text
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
         r.organization_website, r.organization_description,
         r.organization_building_number, r.organization_street_name, r.organization_district,
         r.organization_city, r.organization_postal_code
  from public.access_requests r
  where r.id = p_id and r.review_token_hash = p_token_hash;
$$;
alter function public.get_access_request(uuid, text) owner to postgres;
revoke all on function public.get_access_request(uuid, text) from public, anon, authenticated;
grant execute on function public.get_access_request(uuid, text) to service_role;

-- ---------- 5. accept_access_request: copies the National address ----------
-- The body of 20261209130000_organization_name_taken.sql with the five columns added to the profile copy.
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
  -- and the request is still accepted. 20261230120000: the National address too (none on an older request).
  begin
    update public.organizations o set
      email = request.organization_email, description = request.organization_description,
      address = request.organization_address, maps_url = request.organization_maps_url,
      website = request.organization_website,
      building_number = request.organization_building_number, street_name = request.organization_street_name,
      district = request.organization_district, city = request.organization_city,
      postal_code = request.organization_postal_code,
      updated_at = pg_catalog.now()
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

-- ---------- 6. get_organization_profile: also the National address ----------
-- The body of 20261116140000_organization_settings_per_organization.sql with the five values added.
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
    'buildingNumber', org.building_number, 'streetName', org.street_name, 'district', org.district,
    'city', org.city, 'postalCode', org.postal_code,
    'updatedAt', org.updated_at);
end;
$$;

-- ---------- 7. save_organization_profile ----------
-- The body of 20261206140000_google_maps_link.sql with the National address instead of the address.
create function public.save_organization_profile(
  p_name text, p_email text, p_description text, p_location text,
  p_building_number text, p_street_name text, p_district text, p_city text, p_postal_code text,
  p_maps_url text, p_website text
) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_name text := pg_catalog.btrim(coalesce(p_name, ''));
  v_email text := pg_catalog.btrim(coalesce(p_email, ''));
  v_description text := pg_catalog.btrim(coalesce(p_description, ''));
  v_building_number text := public.national_address_digits(p_building_number);
  v_street_name text := pg_catalog.btrim(coalesce(p_street_name, ''));
  v_district text := pg_catalog.btrim(coalesce(p_district, ''));
  v_city text := pg_catalog.btrim(coalesce(p_city, ''));
  v_postal_code text := public.national_address_digits(p_postal_code);
  v_maps_url text := nullif(pg_catalog.btrim(coalesce(p_maps_url, '')), '');
  v_website text := nullif(pg_catalog.btrim(coalesce(p_website, '')), '');
  url_pattern constant text := '^https://[^[:space:]/?#]+[.][^[:space:]]*$';
  problem text;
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
  -- 20261230120000: the location, one of two. The National address (all five required) or a Google Maps link
  -- (required); the other one is cleared, whatever was sent.
  if p_location = 'national' then
    problem := public.national_address_problem(v_building_number, v_street_name, v_district, v_city, v_postal_code);
    if problem is not null then
      raise exception 'Invalid National address' using errcode = '22023', hint = problem;
    end if;
    v_maps_url := null;
  elsif p_location = 'maps' then
    if v_maps_url is null or pg_catalog.char_length(v_maps_url) > 2048 or not public.is_google_maps_link(v_maps_url) then
      raise exception 'Invalid Google Maps link' using errcode = '22023', hint = 'maps-url';
    end if;
    v_building_number := null; v_street_name := null; v_district := null; v_city := null; v_postal_code := null;
  else
    raise exception 'Invalid location' using errcode = '22023', hint = 'location';
  end if;
  if v_website is not null and (pg_catalog.char_length(v_website) > 2048 or v_website !~* url_pattern) then
    raise exception 'Invalid website' using errcode = '22023', hint = 'website';
  end if;

  select * into before from public.organizations o where o.id = public.current_organization_id() for update;
  changed := pg_catalog.array_remove(array[
    case when v_name is distinct from before.name then 'name' end,
    case when v_email is distinct from before.email then 'email' end,
    case when v_description is distinct from before.description then 'description' end,
    case when v_building_number is distinct from before.building_number then 'buildingNumber' end,
    case when v_street_name is distinct from before.street_name then 'streetName' end,
    case when v_district is distinct from before.district then 'district' end,
    case when v_city is distinct from before.city then 'city' end,
    case when v_postal_code is distinct from before.postal_code then 'postalCode' end,
    case when v_maps_url is distinct from before.maps_url then 'mapsUrl' end,
    case when v_website is distinct from before.website then 'website' end
  ], null);

  -- The old address (organizations.address) is never written: it stays as it was.
  update public.organizations o set
    name = v_name, email = v_email, description = v_description,
    building_number = v_building_number, street_name = v_street_name, district = v_district, city = v_city,
    postal_code = v_postal_code, maps_url = v_maps_url, website = v_website,
    updated_at = pg_catalog.now(), updated_by = (select auth.uid())
  where o.id = before.id;

  insert into public.organization_management_audit (actor_id, action, entity_id, details)
  values ((select auth.uid()), 'save-organization-profile', 'organization', jsonb_build_object('fields', to_jsonb(changed)));

  return public.get_organization_profile();
end;
$$;

alter function public.save_organization_profile(text, text, text, text, text, text, text, text, text, text, text) owner to postgres;
revoke all on function public.save_organization_profile(text, text, text, text, text, text, text, text, text, text, text)
  from public, anon, authenticated, service_role;
grant execute on function public.save_organization_profile(text, text, text, text, text, text, text, text, text, text, text)
  to authenticated;

-- The old signature (a tab opened before this release): refused. Same grants.
create or replace function public.save_organization_profile(
  p_name text, p_email text, p_description text, p_address text, p_maps_url text, p_website text
) returns jsonb
language plpgsql security definer set search_path = '' as $$
begin
  raise exception 'Please refresh the page to save the organization profile.' using errcode = 'P0001', hint = 'refresh-required';
end;
$$;

notify pgrst, 'reload schema';

commit;
