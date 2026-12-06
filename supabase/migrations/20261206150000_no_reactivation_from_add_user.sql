-- Add Staff and Add Admin never reactivate anyone (PBI 18, PBI 23).
--
-- Before: Add Staff with the email of a deactivated staff member of the organization brought them back
-- (add_user reused their account and profile and returned reactivated = true), and Add Admin with a
-- deactivated staff member's email brought them back as an Admin. Add Admin already refused a deactivated
-- Admin's email (deactivated-admin), and Add Staff a deactivated Admin's (admin-managed-separately).
--
-- Now reactivation happens only from the Deactivated Staff tab (reactivate_user) and the Deactivated Admins tab
-- (reactivate_admin), both unchanged. check_new_user, and add_user again under the organization's lock, refuse
-- the email of a deactivated person of the organization (23514):
--   * a deactivated staff member: hint deactivated-staff (Add Staff and Add Admin);
--   * a deactivated Admin: hint deactivated-admin (Add Admin) or admin-managed-separately (Add Staff), as before.
-- Emails compared ignoring case and surrounding spaces. Re-inviting an active staff member whose invitation was
-- cancelled is unchanged. Bodies as in 20261123120000_staff_invitations_reinvite.sql with these checks added;
-- same signatures, owners, grants, SECURITY DEFINER and search_path. No table or row changes.
-- The add-user Edge Function maps deactivated-staff (409): redeploy it BEFORE running this file (the older one
-- would answer a generic failure).
-- Undo: supabase/scripts/rollback_no_reactivation_from_add_user.sql

begin;

CREATE OR REPLACE FUNCTION public.check_new_user(p_email text, p_full_name text, p_phone text, p_position text, p_department_id text, p_roles text[])
 RETURNS void
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  quality boolean;
  system_admin boolean := p_roles is not null and 'admin' = any (p_roles);
  deactivated public.profiles;
begin
  if not public.can_manage_organization() then
    raise exception 'Administrator required' using errcode = '42501';
  end if;
  if p_email is null or p_email <> lower(btrim(p_email)) or char_length(p_email) > 254
    or p_email !~ '^[^[:space:]@]+@[^[:space:]@]+[.][^[:space:]@]+$'
    or char_length(btrim(coalesce(p_full_name, ''))) not between 1 and 100
    or p_phone is null or p_phone !~ '^\+9665[0-9]{8}$'
    or (not system_admin and char_length(btrim(coalesce(p_position, ''))) not between 1 and 100)
    or (not system_admin and p_department_id is null) or p_roles is null
    or not p_roles <@ array['author', 'reviewer', 'approver', 'admin'] then
    raise exception 'Invalid user details' using errcode = '23514', hint = 'invalid';
  end if;
  if exists (select 1 from public.profiles p where p.email = p_email and p.deleted_at is null
      and not (not system_admin and p.organization_id = public.current_organization_id() and public.invitation_cancelled(p.id)
               and not exists (select 1 from public.user_roles r where r.user_id = p.id and r.role = 'admin'))) then
    raise exception 'A user with this email already exists' using errcode = '23514', hint = 'email-taken';
  end if;
  -- One account belongs to one organization: the email of another organization's person, active or
  -- deactivated, is taken too (so add-user never touches that person's sign-in account).
  if exists (select 1 from public.profiles p where p.email = p_email
             and p.organization_id is distinct from public.current_organization_id()) then
    raise exception 'A user with this email already exists' using errcode = '23514', hint = 'email-taken';
  end if;
  -- A deactivated person of this organization comes back only from the Deactivated Staff or Deactivated Admins
  -- tab, never through Add Staff or Add Admin (20261206150000), so add-user never touches their sign-in account.
  select p.* into deactivated from public.profiles p
  where pg_catalog.lower(pg_catalog.btrim(p.email)) = p_email and p.deleted_at is not null
    and p.organization_id = public.current_organization_id()
  limit 1;
  if found then
    if exists (select 1 from public.user_roles r where r.user_id = deactivated.id and r.role = 'admin') then
      if system_admin then
        raise exception 'This Admin was deleted; reactivate them instead' using errcode = '23514', hint = 'deactivated-admin';
      end if;
      raise exception 'Admins are managed on the Admins page' using errcode = '23514', hint = 'admin-managed-separately';
    end if;
    raise exception 'This staff member was deactivated; reactivate them instead' using errcode = '23514', hint = 'deactivated-staff';
  end if;
  if system_admin and cardinality(p_roles) > 1 then
    raise exception 'An admin cannot have any other role' using errcode = '23514', hint = 'admin-exclusive';
  end if;
  if system_admin then return; end if;
  select d.is_quality into quality from public.departments d
  where d.id = p_department_id and d.organization_id = public.current_organization_id()
    and d.removed_at is null and d.deletion_job_id is null;
  if not found then
    raise exception 'Department is no longer available' using errcode = '23514', hint = 'department-unavailable';
  end if;
  if 'approver' = any (p_roles) and not quality then
    raise exception 'Approver is only allowed in the Quality department' using errcode = '23514', hint = 'approver-quality';
  end if;
end;
$function$;

CREATE OR REPLACE FUNCTION public.add_user(p_user_id uuid, p_email text, p_full_name text, p_phone text, p_position text, p_department_id text, p_roles text[])
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  person public.profiles;
  words text[];
  new_name text := btrim(p_full_name);
  current_roles text[];
  readded boolean;
  reinvite boolean := false;
  saved jsonb;
  system_admin boolean := p_roles is not null and 'admin' = any (p_roles);
  new_department text := case when system_admin then null else p_department_id end;
  new_position text := case when system_admin then null else btrim(p_position) end;
begin
  if not public.can_manage_organization() then
    raise exception 'Administrator required' using errcode = '42501';
  end if;
  perform public.lock_organization_changes(public.current_organization_id());
  -- Again, under the lock, and now no one else can add this email at the same moment.
  perform public.check_new_user(p_email, p_full_name, p_phone, new_position, new_department, p_roles);

  -- The account must be this person's: an admin can't attach a profile to someone else's account.
  if not exists (select 1 from auth.users u where u.id = p_user_id and u.deleted_at is null and lower(u.email) = p_email) then
    raise exception 'Invalid user details' using errcode = '23514', hint = 'invalid';
  end if;

  select * into person from public.profiles p where p.id = p_user_id for update;
  readded := found;
  -- One account belongs to one organization: a profile in another organization can't be added here.
  if readded and person.organization_id is distinct from public.current_organization_id() then
    raise exception 'A user with this email already exists' using errcode = '23514', hint = 'email-taken';
  end if;
  -- A deactivated profile is never brought back here (20261206150000): only from the Deactivated Staff or
  -- Deactivated Admins tab. check_new_user refuses its email; this also covers an account whose sign-in email
  -- differs from the profile's.
  if readded and person.deleted_at is not null then
    if exists (select 1 from public.user_roles r where r.user_id = person.id and r.role = 'admin') then
      if system_admin then
        raise exception 'This Admin was deleted; reactivate them instead' using errcode = '23514', hint = 'deactivated-admin';
      end if;
      raise exception 'Admins are managed on the Admins page' using errcode = '23514', hint = 'admin-managed-separately';
    end if;
    raise exception 'This staff member was deactivated; reactivate them instead' using errcode = '23514', hint = 'deactivated-staff';
  end if;
  -- Re-invite: an active staff member whose invitation was cancelled (never an Admin, never by Add Admin).
  reinvite := readded and person.deleted_at is null and not system_admin and public.invitation_cancelled(person.id)
    and not exists (select 1 from public.user_roles r where r.user_id = person.id and r.role = 'admin');
  if readded and person.deleted_at is null and not reinvite then
    raise exception 'A user with this email already exists' using errcode = '23514', hint = 'email-taken';
  end if;

  -- Reactivation: Add Staff never brings back a former Admin (Admins are managed on the Admins page).
  if readded and not system_admin and exists (select 1 from public.user_roles r where r.user_id = person.id and r.role = 'admin') then
    raise exception 'Admins are managed on the Admins page' using errcode = '23514', hint = 'admin-managed-separately';
  end if;
  -- Add Admin never brings back a deleted Admin either: they are reactivated from the Deactivated Admins tab.
  if readded and system_admin and exists (select 1 from public.user_roles r where r.user_id = person.id and r.role = 'admin') then
    raise exception 'This Admin was deleted; reactivate them instead' using errcode = '23514', hint = 'deactivated-admin';
  end if;

  -- Only for this person, only in this transaction (user_roles_guard_admin).
  perform pg_catalog.set_config('hawkim.adding_user', p_user_id::text, true);

  if readded then
    update public.profiles p set deleted_at = null, email = p_email where p.id = person.id;
    select coalesce(array_agg(r.role::text), '{}') into current_roles from public.user_roles r where r.user_id = person.id;
    -- Reactivation and re-invite: no session from before comes back.
    delete from auth.sessions s where s.user_id = person.id;
    delete from auth.refresh_tokens t where t.user_id = person.id::text;
  else
    -- Initials as in accept_access_request and update_user_details.
    words := pg_catalog.regexp_split_to_array(new_name, '\s+');
    insert into public.profiles (id, full_name, email, initials, department_id, phone, "position")
    values (p_user_id, new_name, p_email, upper(case
        when pg_catalog.array_length(words, 1) >= 2 then left(words[1], 1) || left(words[pg_catalog.array_length(words, 1)], 1)
        else left(words[1], 2)
      end), new_department, p_phone, new_position);
    current_roles := '{}';
  end if;

  -- The same save as Edit Staff: its rules, role order and audit row.
  saved := public.save_user(p_user_id, p_full_name, p_phone, new_position, new_department, p_roles,
    case when readded then person.department_id else new_department end, current_roles);

  perform pg_catalog.set_config('hawkim.adding_user', '', true);

  insert into public.organization_management_audit (actor_id, action, entity_id, details)
  values ((select auth.uid()), 'add-user', p_user_id::text, jsonb_build_object('readded', readded));
  if reinvite then
    insert into public.organization_management_audit (actor_id, action, entity_id, details)
    values ((select auth.uid()), 'reinvite-user', p_user_id::text, jsonb_build_object('email', p_email));
  elsif readded then
    -- Reactivation: its own audit row, with when the profile had been deactivated.
    insert into public.organization_management_audit (actor_id, action, entity_id, details)
    values ((select auth.uid()), 'reactivate-user', p_user_id::text, jsonb_build_object(
      'email', p_email, 'deactivatedAt', person.deleted_at, 'systemAdmin', system_admin));
  end if;

  return saved || jsonb_build_object('id', p_user_id, 'email', p_email, 'reactivated', readded and not reinvite, 'reinvited', reinvite);
end;
$function$;

alter function public.check_new_user(text, text, text, text, text, text[]) owner to postgres;
alter function public.add_user(uuid, text, text, text, text, text, text[]) owner to postgres;

commit;
