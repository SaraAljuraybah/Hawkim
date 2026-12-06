-- A division's email is unique within its organization (PBI 14).
--
-- Before: two divisions of an organization could have the same email.
--
-- Now, among the organization's active divisions (is_active is not false, as for division names), an email is
-- used once, ignoring case and surrounding spaces:
--   1. save_division (add and edit) refuses a used email: 'Division email already exists' (23505). The website
--      shows "This email is already used by another division." under Email. The body is
--      20261119130000_division_department_email_description_required.sql's with that check added after the
--      name check; same signature, owner, grants, SECURITY DEFINER and search_path.
--   2. divisions_organization_email_unique: a partial unique index on (organization_id, lower(btrim(email))),
--      for two saves at the same moment. Divisions without an email (the default divisions of a new
--      organization) are left out.
-- Existing rows are never changed. If two active divisions of one organization already share an email, the
-- migration stops before changing anything and says so (check with the query given alongside this file).
-- No Edge Function to redeploy.
-- Undo: supabase/scripts/rollback_unique_division_email.sql

begin;

-- ---------- 0. Existing data ----------
do $$
declare
  duplicates integer;
begin
  select count(*) into duplicates from (
    select 1 from public.divisions d
    where d.is_active is not false and nullif(btrim(d.email), '') is not null
    group by d.organization_id, lower(btrim(d.email))
    having count(*) > 1
  ) x;
  if duplicates > 0 then
    raise exception '20261206160000: % email(s) are used by more than one active division of the same organization; nothing was changed. Resolve them first.', duplicates;
  end if;
end;
$$;

-- ---------- 1. save_division ----------
CREATE OR REPLACE FUNCTION public.save_division(p_id text, p_name text, p_description text, p_email text, p_expected_updated_at timestamp with time zone DEFAULT NULL::timestamp with time zone)
 RETURNS text
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare target text; old public.divisions;
begin
  if not public.can_manage_organization() then raise exception 'Administrator required' using errcode = '42501'; end if;
  perform public.lock_organization_changes(public.current_organization_id());
  if exists(select 1 from public.divisions where organization_id = public.current_organization_id() and is_active is not false
    and lower(btrim(name)) = lower(btrim(p_name)) and id is distinct from p_id) then
    raise exception 'Division name already exists' using errcode = '23505';
  end if;
  -- One email per active division of the organization, ignoring case and spaces (20261206160000).
  if nullif(btrim(coalesce(p_email,'')),'') is not null and exists(select 1 from public.divisions where organization_id = public.current_organization_id()
    and is_active is not false and lower(btrim(email)) = lower(btrim(p_email)) and id is distinct from p_id) then
    raise exception 'Division email already exists' using errcode = '23505';
  end if;
  if p_id is null then
    -- Email and description are required (blank counts as empty); checked last, so the other refusals stay as they were.
    if nullif(btrim(coalesce(p_email,'')),'') is null then raise exception 'Enter an email address' using errcode='23514'; end if;
    if nullif(btrim(coalesce(p_description,'')),'') is null then raise exception 'Enter a description' using errcode='23514'; end if;
    target := 'division-' || gen_random_uuid()::text;
    insert into public.divisions(id,name,description,email) values(target,p_name,p_description,p_email);
  else
    select * into old from public.divisions where id = p_id and organization_id = public.current_organization_id() and is_active is not false for update;
    if not found or old.updated_at is distinct from p_expected_updated_at then raise exception 'Organization changed; refresh and try again' using errcode = 'P0001', hint = 'conflict'; end if;
    -- Email and description are required (blank counts as empty); checked last, so the other refusals stay as they were.
    if nullif(btrim(coalesce(p_email,'')),'') is null then raise exception 'Enter an email address' using errcode='23514'; end if;
    if nullif(btrim(coalesce(p_description,'')),'') is null then raise exception 'Enter a description' using errcode='23514'; end if;
    target := p_id;
    update public.divisions set name=p_name,description=p_description,email=p_email where id=target;
  end if;
  insert into public.organization_management_audit(actor_id,action,entity_id) values(auth.uid(),'save-division',target);
  return target;
end; $function$;

-- ---------- 2. The index ----------
create unique index divisions_organization_email_unique
  on public.divisions (organization_id, lower(btrim(email)))
  where is_active is not false and nullif(btrim(email), '') is not null;

commit;
