-- A department or division email is used once within its organization (Release 1).
--
-- Rule: within one organization, an email (trimmed, ignoring case) belongs to at most ONE active department
-- (removed_at is null) or active division (is_active is not false): no two departments, no two divisions, and no
-- department and division share it. Removed departments and inactive divisions don't count. An empty email is allowed.
--
-- New saves only. The live database already has departments sharing an email (two organizations, MedCare among
-- them), so there is no unique index and NO existing row is changed, merged or deleted. Saving a row that keeps its
-- own email (unchanged, ignoring case and spaces) is always allowed, so those departments can still be edited.
--
--   1. unit_email_in_use(): whether another active department or division of the organization has the email.
--   2. save_department and save_division refuse a new or changed email that is in use: 'email_in_use_unit' (23505),
--      after their existing name checks. The website shows "This email is already used by another department or
--      division." under Email. Bodies: save_department as in 20261124120000_departments_always_in_a_division.sql,
--      save_division as in 20261206160000_unique_division_email.sql (its own 'Division email already exists' check
--      stays first), each with the check added; same signatures, SECURITY DEFINER, search_path and grants.
--   3. guard_unit_email(): BEFORE INSERT OR UPDATE OF email on public.departments and public.divisions, the same rule
--      on every other path ('email_in_use_unit', 23505). It takes the organization-changes lock first, so two saves
--      at the same moment can't both pass.
--
-- No Edge Function to redeploy.
-- Undo: supabase/scripts/rollback_unique_unit_email.sql

begin;

-- ---------- 1. The check ----------
create function public.unit_email_in_use(p_organization_id uuid, p_email text, p_except_department text, p_except_division text)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select nullif(pg_catalog.btrim(coalesce(p_email, '')), '') is not null and (
    exists (select 1 from public.departments d
      where d.organization_id = p_organization_id and d.removed_at is null and d.id is distinct from p_except_department
        and pg_catalog.lower(pg_catalog.btrim(d.email)) = pg_catalog.lower(pg_catalog.btrim(p_email)))
    or exists (select 1 from public.divisions v
      where v.organization_id = p_organization_id and v.is_active is not false and v.id is distinct from p_except_division
        and pg_catalog.lower(pg_catalog.btrim(v.email)) = pg_catalog.lower(pg_catalog.btrim(p_email))));
$$;
alter function public.unit_email_in_use(uuid, text, text, text) owner to postgres;
revoke all on function public.unit_email_in_use(uuid, text, text, text) from public, anon, authenticated;

-- ---------- 2. save_department ----------
create or replace function public.save_department(p_id text, p_name text, p_initials text, p_description text, p_division_id text,
  p_expected_updated_at timestamp with time zone default null, p_email text default null)
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare target text; old public.departments; v_email text := nullif(btrim(p_email), '');
begin
  if not public.can_manage_organization() then raise exception 'Administrator required' using errcode='42501'; end if;
  perform public.lock_organization_changes(public.current_organization_id());
  if p_name is null or length(btrim(p_name)) not between 1 and 60
    or p_initials is null or btrim(p_initials) !~ '^[A-Za-z]{2,3}$'
    or length(btrim(coalesce(p_description,''))) > 200
    or (v_email is not null and (length(v_email) > 254 or v_email !~ '^[^[:space:]@]+@[^[:space:]@]+[.][^[:space:]@]+$')) then
    raise exception 'Invalid department fields' using errcode='23514';
  end if;
  if p_division_id is not null and not exists(select 1 from public.divisions where id=p_division_id and organization_id = public.current_organization_id()
    and is_active is not false for share) then
    raise exception 'Select an active division' using errcode='23514';
  end if;
  -- 20261124120000: every department has a division, new or edited.
  if p_division_id is null then raise exception 'Select a division' using errcode='23514'; end if;
  if exists(select 1 from public.departments where organization_id = public.current_organization_id() and removed_at is null and id is distinct from p_id
    and (lower(btrim(name))=lower(btrim(p_name)) or upper(btrim(initials))=upper(btrim(p_initials)))) then
    raise exception 'Department name or initials already exists' using errcode='23505';
  end if;
  -- 20261208130000: one email per active department or division of the organization. A department that keeps its own
  -- email (even one shared before this rule) is not refused.
  if public.unit_email_in_use(public.current_organization_id(), v_email, p_id, null)
    and not exists(select 1 from public.departments where id = p_id and organization_id = public.current_organization_id()
      and removed_at is null and lower(btrim(email)) = lower(v_email)) then
    raise exception 'email_in_use_unit' using errcode='23505';
  end if;
  if p_id is null then
    -- Email and description are required (blank counts as empty); checked last, so the other refusals stay as they were.
    if nullif(btrim(coalesce(p_email,'')),'') is null then raise exception 'Enter an email address' using errcode='23514'; end if;
    if nullif(btrim(coalesce(p_description,'')),'') is null then raise exception 'Enter a description' using errcode='23514'; end if;
    target := 'department-' || gen_random_uuid()::text;
    insert into public.departments(id,name,initials,description,division_id,email)
      values(target,btrim(p_name),upper(btrim(p_initials)),btrim(coalesce(p_description,'')),p_division_id,v_email);
  else
    select * into old from public.departments where id=p_id and organization_id = public.current_organization_id() and removed_at is null for update;
    if not found or old.updated_at is distinct from p_expected_updated_at then raise exception 'Organization changed; refresh and try again' using errcode = 'P0001', hint = 'conflict'; end if;
    -- 20261120120000: a default department keeps its name (and the initials generated from it).
    if old.system_key is not null and (btrim(p_name) is distinct from old.name or upper(btrim(p_initials)) is distinct from old.initials) then
      raise exception 'A default department''s name can''t be changed' using errcode = '23514', hint = 'default-department';
    end if;
    -- Email and description are required (blank counts as empty); checked last, so the other refusals stay as they were.
    if nullif(btrim(coalesce(p_email,'')),'') is null then raise exception 'Enter an email address' using errcode='23514'; end if;
    if nullif(btrim(coalesce(p_description,'')),'') is null then raise exception 'Enter a description' using errcode='23514'; end if;
    target := p_id;
    update public.departments set name=btrim(p_name),initials=upper(btrim(p_initials)),description=btrim(coalesce(p_description,'')),
      division_id=p_division_id,email=v_email,updated_at=clock_timestamp() where id=target;
  end if;
  insert into public.organization_management_audit(actor_id,action,entity_id) values(auth.uid(),'save-department',target);
  return target;
end; $$;

-- ---------- 2. save_division ----------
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
  -- 20261208130000: nor the email of an active department of the organization. A division that keeps its own email
  -- (even one shared before this rule) is not refused.
  if public.unit_email_in_use(public.current_organization_id(), p_email, null, p_id)
    and not exists(select 1 from public.divisions where id = p_id and organization_id = public.current_organization_id()
      and is_active is not false and lower(btrim(email)) = lower(btrim(p_email))) then
    raise exception 'email_in_use_unit' using errcode = '23505';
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

-- ---------- 3. The rule, on every path ----------
create function public.guard_unit_email() returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  -- An empty email, or an update that keeps the row's own email (ignoring case and spaces), always passes.
  if nullif(pg_catalog.btrim(coalesce(new.email, '')), '') is null then return new; end if;
  if tg_op = 'UPDATE' and pg_catalog.lower(pg_catalog.btrim(coalesce(old.email, ''))) = pg_catalog.lower(pg_catalog.btrim(new.email)) then
    return new;
  end if;
  if tg_table_name = 'departments' then
    if new.removed_at is not null then return new; end if;
    perform public.lock_organization_changes(new.organization_id);
    if public.unit_email_in_use(new.organization_id, new.email, new.id, null) then
      raise exception 'email_in_use_unit' using errcode = '23505';
    end if;
  else
    if new.is_active is false then return new; end if;
    perform public.lock_organization_changes(new.organization_id);
    if public.unit_email_in_use(new.organization_id, new.email, null, new.id) then
      raise exception 'email_in_use_unit' using errcode = '23505';
    end if;
  end if;
  return new;
end;
$$;
alter function public.guard_unit_email() owner to postgres;
revoke all on function public.guard_unit_email() from public, anon, authenticated;

-- Named after a0_organization (20261116120000), which sets organization_id: BEFORE triggers run in name order.
create trigger departments_unit_email_guard before insert or update of email on public.departments
  for each row execute function public.guard_unit_email();
create trigger divisions_unit_email_guard before insert or update of email on public.divisions
  for each row execute function public.guard_unit_email();

notify pgrst, 'reload schema';

commit;
