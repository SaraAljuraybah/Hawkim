-- Google Maps link: only a Google Maps link (PBI 13).
--
-- Before: the Google Maps field of the Organization Profile (save_organization_profile) and of Request Hawkim
-- (submit_access_request) took any https:// link, a YouTube one included.
--
-- Now both refuse anything but a Google Maps link (is_google_maps_link): https:// on google.com/maps or another
-- Google country domain with /maps, maps.google.com, maps.app.goo.gl or goo.gl/maps. The refusals are the
-- same as before (save_organization_profile: 22023 hint maps-url; submit_access_request:
-- invalid_organization_details hint organization-maps-url); the website keeps the plain https:// rule.
-- Bodies: save_organization_profile as in 20261116140000_organization_settings_per_organization.sql,
-- submit_access_request as in 20261206130000_email_registered.sql, each with that one check changed. Same
-- signatures, owners, grants, SECURITY DEFINER and search_path. No table or row changes: a link saved earlier
-- stays as it is, and must be a Google Maps link the next time the profile is saved.
-- No Edge Function to redeploy (access-requests already answers 400 invalid for these refusals).
-- Undo: supabase/scripts/rollback_google_maps_link.sql

begin;

-- Whether a (trimmed) link is a Google Maps link: https:// on google.com/maps or another Google country domain with
-- /maps (google.sa, google.com.sa, google.co.uk, ..., with or without www.), maps.google.com, maps.app.goo.gl/...
-- or goo.gl/maps; ignoring case, no spaces. The same rule as GOOGLE_MAPS_PATTERN in
-- frontend/src/lib/organizationDetails.ts.
create function public.is_google_maps_link(p_url text) returns boolean
language sql
immutable
set search_path = ''
as $$
  select coalesce(p_url ~* ('^https://('
    || '(www\.)?google\.(com|[a-z]{2}|com?\.[a-z]{2})/maps([/?#][^[:space:]]*)?'
    || '|maps\.google\.com([/?#][^[:space:]]*)?'
    || '|maps\.app\.goo\.gl/[^[:space:]]+'
    || '|goo\.gl/maps([/?#][^[:space:]]*)?'
    || ')$'), false)
$$;

alter function public.is_google_maps_link(text) owner to postgres;

-- ---------- save_organization_profile ----------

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

-- ---------- submit_access_request ----------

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

commit;
