-- Sent Invitations on the Admins page, and re-inviting an Admin whose invitation was cancelled.
--
-- Builds on 20261122120000_staff_invitations.sql, 20261123120000_staff_invitations_reinvite.sql and
-- 20261206150000_no_reactivation_from_add_user.sql. Additive: no table or row changes; one new function each for
-- the tab and the add-user Edge Function, and the bodies below with these rules added (same signatures, owners,
-- grants, SECURITY DEFINER and search_path).
--
-- - get_admin_invitations (NEW): the Admins page's Sent Invitations tab, for any active Admin: the caller's
--   organization's Admins whose invitation isn't activated (waiting, or cancelled: on no Admins tab).
-- - cancel_invitation: an Admin's invitation can now be cancelled, by the Super Admin only (super-admin-required),
--   and never the Super Admin's own (super-admin-protected). Staff are unchanged.
-- - claim_invitation_resend: only the Super Admin resends an Admin's invitation (super-admin-required). Staff
--   are unchanged.
-- - get_my_expired_invitations: an expired Admin invitation is notified to the Super Admin only (the one who can
--   resend it). Staff invitations are unchanged.
-- - cancelled_invitation_role (NEW): for the add-user Edge Function, as the calling Admin: 'staff' or 'admin' for
--   a person of the caller's organization whose invitation was cancelled, otherwise null.
-- - check_new_user / add_user: Add Admin with the email of an Admin whose invitation was cancelled re-invites them
--   (the same account and profile, the details entered, their sessions ended, audited as reinvite-user,
--   reinvited = true), as Add Staff already does for staff, by the Super Admin only (super-admin-required, as
--   Resend and Cancel of an Admin's invitation). Add Staff never re-invites an Admin, and Add Admin never re-invites
--   a staff member (email-taken, as before).
--
-- Deploy order: this migration first, then the add-user and cancel-invitation Edge Functions, then the website.
-- Rollback: supabase/scripts/rollback_admin_invitations.sql.

begin;

-- ---------- Sent Invitations (Admins page) ----------

-- The caller's organization's Admins whose invitation isn't activated: still waiting (cancelled = false; expired
-- is decided here, by the database's clock), or cancelled (so the Admins page lists them on no tab). Deleted
-- Admins are on Deactivated Admins, not here. Any active Admin may read it.
create function public.get_admin_invitations()
returns table (user_id uuid, sent_at timestamptz, expires_at timestamptz, expired boolean, cancelled boolean)
language plpgsql stable security definer set search_path = '' as $$
begin
  if not public.can_manage_organization() then
    raise exception 'Administrator required' using errcode = '42501', hint = 'forbidden';
  end if;
  return query
    select i.user_id, i.sent_at, i.sent_at + public.invitation_lifetime(),
           pg_catalog.now() >= i.sent_at + public.invitation_lifetime(), i.cancelled_at is not null
    from public.user_invitations i
    join public.profiles p on p.id = i.user_id and p.deleted_at is null and p.organization_id = public.current_organization_id()
    where i.organization_id = public.current_organization_id()
      and public.invitation_pending(i)
      and exists (select 1 from public.user_roles r where r.user_id = i.user_id and r.role = 'admin')
    order by i.sent_at desc, i.user_id;
end;
$$;

-- ---------- Cancel ----------

-- As 20261122120000, except that an Admin's invitation can be cancelled by the Super Admin (never the Super
-- Admin's own); before, every Admin was refused with admin-managed-separately.
-- (is_super_admin() is null in an organization without a Super Admin: that counts as "not the Super Admin".)
create or replace function public.cancel_invitation(p_user_id uuid) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  me uuid := (select auth.uid());
  invitation public.user_invitations;
  stamp timestamptz := pg_catalog.now();
begin
  if not public.can_manage_organization() then
    raise exception 'Administrator required' using errcode = '42501', hint = 'forbidden';
  end if;
  perform 1 from public.profiles p where p.id = p_user_id and p.organization_id = public.current_organization_id()
    and p.deleted_at is null for update;
  if not found then
    raise exception 'No such person' using errcode = 'P0002', hint = 'not-found';
  end if;
  if exists (select 1 from public.user_roles r where r.user_id = p_user_id and r.role = 'admin') then
    if not coalesce(public.is_super_admin(), false) then
      raise exception 'Only the Super Admin can do this' using errcode = '42501', hint = 'super-admin-required';
    end if;
    if p_user_id = public.super_admin_id() then
      raise exception 'The Super Admin''s invitation can''t be cancelled' using errcode = '23514', hint = 'super-admin-protected';
    end if;
  end if;
  select * into invitation from public.user_invitations i where i.user_id = p_user_id for update;
  if not found then
    raise exception 'No invitation recorded' using errcode = 'P0002', hint = 'no-invitation';
  end if;
  if invitation.cancelled_at is not null then
    return jsonb_build_object('cancelledAt', invitation.cancelled_at, 'already', true);
  end if;
  if not public.invitation_pending(invitation) then
    raise exception 'Already activated' using errcode = '23514', hint = 'already-activated';
  end if;
  update public.user_invitations i set cancelled_at = stamp, cancelled_by = me where i.user_id = p_user_id;
  insert into public.organization_management_audit (actor_id, action, entity_id, details)
  values (me, 'invitation-cancelled', p_user_id::text, jsonb_build_object('sentAt', invitation.sent_at));
  return jsonb_build_object('cancelledAt', stamp, 'already', false);
end;
$$;

-- ---------- Resend ----------

-- As 20261122120000, plus: only the Super Admin resends an Admin's invitation (before, only the Super Admin's own
-- invitation needed the Super Admin).
create or replace function public.claim_invitation_resend(p_user_id uuid) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  me uuid := (select auth.uid());
  invitation public.user_invitations;
  account_email text;
  claimed timestamptz := pg_catalog.now();
  new_ref uuid := gen_random_uuid();
begin
  if not public.can_manage_organization() then
    raise exception 'Administrator required' using errcode = '42501', hint = 'forbidden';
  end if;
  perform 1 from public.profiles p where p.id = p_user_id and p.organization_id = public.current_organization_id()
    and p.deleted_at is null for update;
  if not found then
    raise exception 'No such person' using errcode = 'P0002', hint = 'not-found';
  end if;
  select * into invitation from public.user_invitations i where i.user_id = p_user_id for update;
  if found and invitation.cancelled_at is not null then
    raise exception 'The invitation was cancelled' using errcode = '23514', hint = 'cancelled';
  end if;
  select u.email into account_email from auth.users u
  where u.id = p_user_id and u.deleted_at is null and (u.banned_until is null or u.banned_until <= pg_catalog.now());
  if account_email is null then
    raise exception 'The account is blocked' using errcode = '23514', hint = 'account-blocked';
  end if;
  if (p_user_id = public.super_admin_id()
      or exists (select 1 from public.user_roles r where r.user_id = p_user_id and r.role = 'admin'))
    and not coalesce(public.is_super_admin(), false) then
    raise exception 'Only the Super Admin can do this' using errcode = '42501', hint = 'super-admin-required';
  end if;
  if invitation.user_id is null then
    raise exception 'No invitation recorded' using errcode = 'P0002', hint = 'no-invitation';
  end if;
  if not public.invitation_pending(invitation) then
    raise exception 'Already activated' using errcode = '23514', hint = 'already-activated';
  end if;
  if claimed < invitation.sent_at + public.invitation_lifetime() then
    raise exception 'The invitation is still valid' using errcode = '23514', hint = 'still-valid';
  end if;
  update public.user_invitations i
  set previous_sent_at = i.sent_at, previous_sent_by = i.sent_by, previous_link_ref = i.link_ref,
      sent_at = claimed, sent_by = me, activated_at = null, link_ref = new_ref
  where i.user_id = p_user_id;
  insert into public.organization_management_audit (actor_id, action, entity_id, details)
  values (me, 'invitation-resent', p_user_id::text, jsonb_build_object('linkRef', new_ref));
  return jsonb_build_object('email', account_email, 'claimedAt', claimed, 'linkRef', new_ref);
end;
$$;

-- ---------- Bell notifications: an expired Admin invitation goes to the Super Admin ----------

-- As 20261122120000, except that an Admin's expired invitation is notified to the Super Admin only (only they
-- can resend it). Staff invitations: the sender, else the Super Admin, else every active Admin, as before.
create or replace function public.get_my_expired_invitations()
returns table (user_id uuid, name text, email text, kind text, sent_at timestamptz, expired_at timestamptz)
language plpgsql stable security definer set search_path = '' as $$
declare
  me uuid := (select auth.uid());
  chief uuid := public.super_admin_id();
  chief_active boolean := chief is not null and public.is_active_admin(chief);
begin
  if not public.can_manage_organization() then
    raise exception 'Administrator required' using errcode = '42501', hint = 'forbidden';
  end if;
  return query
    select x.user_id, x.full_name, x.email, x.kind, x.sent_at, x.expired_at
    from (
      select i.user_id, p.full_name, u.email::text as email,
             case when exists (select 1 from public.user_roles r where r.user_id = i.user_id and r.role = 'admin') then 'admin' else 'staff' end as kind,
             i.sent_at, i.sent_at + public.invitation_lifetime() as expired_at, i.sent_by
      from public.user_invitations i
      join public.profiles p on p.id = i.user_id and p.deleted_at is null
      join auth.users u on u.id = i.user_id and u.deleted_at is null and (u.banned_until is null or u.banned_until <= pg_catalog.now())
      where i.organization_id = public.current_organization_id()
        and public.invitation_pending(i)
        and i.cancelled_at is null
        and pg_catalog.now() >= i.sent_at + public.invitation_lifetime()
    ) x
    where case
        when x.kind = 'admin' then chief = me
        when x.sent_by is not null and public.is_active_admin(x.sent_by) then x.sent_by = me
        when chief_active then chief = me
        else true -- No active sender or Super Admin: every active Admin (the caller is one).
      end
    order by x.sent_at, x.user_id;
end;
$$;

-- ---------- Re-invite ----------

-- For the add-user Edge Function, as the calling Admin: 'admin' or 'staff' for an active person of the caller's
-- organization whose invitation was cancelled (Add Admin or Add Staff then re-invites them); otherwise null.
create function public.cancelled_invitation_role(p_user_id uuid) returns text
language plpgsql stable security definer set search_path = '' as $$
begin
  if not public.can_manage_organization() then
    raise exception 'Administrator required' using errcode = '42501', hint = 'forbidden';
  end if;
  if not exists (select 1 from public.profiles p where p.id = p_user_id and p.organization_id = public.current_organization_id()
      and p.deleted_at is null)
    or not public.invitation_cancelled(p_user_id) then
    return null;
  end if;
  return case when exists (select 1 from public.user_roles r where r.user_id = p_user_id and r.role = 'admin') then 'admin' else 'staff' end;
end;
$$;

-- As 20261206150000, except that Add Admin doesn't call the email of an Admin of this organization whose
-- invitation was cancelled taken (they are re-invited, by the Super Admin only), as Add Staff already did for staff.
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
  -- Re-inviting an Admin whose invitation was cancelled: the Super Admin only (as Resend and Cancel), refused here
  -- before the add-user Edge Function touches their sign-in account.
  if system_admin and not coalesce(public.is_super_admin(), false) and exists (select 1 from public.profiles p
      where p.email = p_email and p.deleted_at is null and p.organization_id = public.current_organization_id()
        and public.invitation_cancelled(p.id)
        and exists (select 1 from public.user_roles r where r.user_id = p.id and r.role = 'admin')) then
    raise exception 'Only the Super Admin can do this' using errcode = '42501', hint = 'super-admin-required';
  end if;
  -- Taken, except a person of this organization whose invitation was cancelled, added again the same way:
  -- a staff member by Add Staff, an Admin by Add Admin (both re-invite them).
  if exists (select 1 from public.profiles p where p.email = p_email and p.deleted_at is null
      and not (p.organization_id = public.current_organization_id() and public.invitation_cancelled(p.id)
               and system_admin = exists (select 1 from public.user_roles r where r.user_id = p.id and r.role = 'admin'))) then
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

-- As 20261206150000, plus the re-invite of an Admin whose invitation was cancelled, by Add Admin and the Super Admin
-- only: the same account and profile, with the details entered, their sessions ended, audited as reinvite-user,
-- and `reinvited` returned.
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
  person_admin boolean := false;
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
  person_admin := readded and exists (select 1 from public.user_roles r where r.user_id = person.id and r.role = 'admin');
  -- A deactivated profile is never brought back here (20261206150000): only from the Deactivated Staff or
  -- Deactivated Admins tab. check_new_user refuses its email; this also covers an account whose sign-in email
  -- differs from the profile's.
  if readded and person.deleted_at is not null then
    if person_admin then
      if system_admin then
        raise exception 'This Admin was deleted; reactivate them instead' using errcode = '23514', hint = 'deactivated-admin';
      end if;
      raise exception 'Admins are managed on the Admins page' using errcode = '23514', hint = 'admin-managed-separately';
    end if;
    raise exception 'This staff member was deactivated; reactivate them instead' using errcode = '23514', hint = 'deactivated-staff';
  end if;
  -- Re-invite: an active person whose invitation was cancelled, added again the same way (a staff member by Add
  -- Staff, an Admin by Add Admin).
  reinvite := readded and person.deleted_at is null and public.invitation_cancelled(person.id) and system_admin = person_admin;
  -- An Admin's re-invite: the Super Admin only (check_new_user says so too; again here, under the lock).
  if reinvite and person_admin and not coalesce(public.is_super_admin(), false) then
    raise exception 'Only the Super Admin can do this' using errcode = '42501', hint = 'super-admin-required';
  end if;
  if readded and person.deleted_at is null and not reinvite then
    raise exception 'A user with this email already exists' using errcode = '23514', hint = 'email-taken';
  end if;

  -- Reactivation: Add Staff never brings back a former Admin (Admins are managed on the Admins page).
  if readded and not system_admin and person_admin then
    raise exception 'Admins are managed on the Admins page' using errcode = '23514', hint = 'admin-managed-separately';
  end if;
  -- Add Admin never brings back a deleted Admin either: they are reactivated from the Deactivated Admins tab.
  if readded and system_admin and person_admin and not reinvite then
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
    values ((select auth.uid()), 'reinvite-user', p_user_id::text, jsonb_build_object('email', p_email, 'systemAdmin', system_admin));
  elsif readded then
    -- Reactivation: its own audit row, with when the profile had been deactivated.
    insert into public.organization_management_audit (actor_id, action, entity_id, details)
    values ((select auth.uid()), 'reactivate-user', p_user_id::text, jsonb_build_object(
      'email', p_email, 'deactivatedAt', person.deleted_at, 'systemAdmin', system_admin));
  end if;

  return saved || jsonb_build_object('id', p_user_id, 'email', p_email, 'reactivated', readded and not reinvite, 'reinvited', reinvite);
end;
$function$;

-- ---------- Ownership and grants ----------

alter function public.get_admin_invitations() owner to postgres;
alter function public.cancel_invitation(uuid) owner to postgres;
alter function public.claim_invitation_resend(uuid) owner to postgres;
alter function public.get_my_expired_invitations() owner to postgres;
alter function public.cancelled_invitation_role(uuid) owner to postgres;
alter function public.check_new_user(text, text, text, text, text, text[]) owner to postgres;
alter function public.add_user(uuid, text, text, text, text, text, text[]) owner to postgres;

revoke all on function public.get_admin_invitations(), public.cancelled_invitation_role(uuid) from public, anon, authenticated, service_role;
grant execute on function public.get_admin_invitations(), public.cancelled_invitation_role(uuid) to authenticated;

notify pgrst, 'reload schema';

commit;
