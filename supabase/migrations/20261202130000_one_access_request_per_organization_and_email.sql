-- Request Hawkim: one request per organization name and one per email address (PBI 1).
--
-- Before: a name was refused (organization_taken) only while a pending or accepted request had it, so
-- a rejected organization could apply again; one email could send up to 3 requests in 24 hours
-- (too_many_requests).
--
-- Now submit_access_request() refuses a new request when ANY earlier request, whatever its status
-- (pending, accepted or rejected), old ones included:
--   * has the same organization name, ignoring case, surrounding spaces and repeated inner spaces:
--     organization_taken (as before);
--   * has the same contact email, ignoring case and surrounding spaces: email_taken (new).
-- The 3-per-24-hours limit is gone: one request per email replaces it.
--
-- Two partial unique indexes enforce the same rules for requests stored from this migration on, so two
-- submissions at the same moment can't both get through; their violations become organization_taken
-- and email_taken. Older rows are left out of the indexes, because the live table may already have a
-- name or an email more than once, and existing rows are never changed. The indexes start at the
-- moment the migration runs (written into their definitions), so a request sent between writing this
-- file and applying it can't make the migration fail. access_requests_organization_unique
-- (20261110150000) stays: it only repeats part of the rule.
--
-- submit_access_request() is replaced with the same signature, owner, grants, SECURITY DEFINER and
-- search_path; its body is 20261115120000_request_organization_details.sql's with the two checks
-- changed. No table, row or other function changes. The access-requests Edge Function maps
-- email_taken (409); redeploy it with this migration.
-- Undo: supabase/scripts/rollback_one_access_request_per_organization_and_email.sql

begin;

do $$
declare
  since text := pg_catalog.quote_literal(pg_catalog.now()::text);
begin
  execute 'create unique index access_requests_organization_once on public.access_requests '
    || '(lower(regexp_replace(trim(organization), ''\s+'', '' '', ''g''))) where created_at >= ' || since || '::timestamptz';
  execute 'create unique index access_requests_email_once on public.access_requests '
    || '(lower(trim(email))) where created_at >= ' || since || '::timestamptz';
end;
$$;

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
  if v_maps_url is not null and (pg_catalog.char_length(v_maps_url) > 2048 or v_maps_url !~* url_pattern) then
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
