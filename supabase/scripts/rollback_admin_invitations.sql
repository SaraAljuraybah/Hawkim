-- Undo 20261230130000_admin_invitations.sql: the Admins page's Sent Invitations and re-inviting a cancelled Admin.
--
-- Puts back the bodies these functions had before (cancel_invitation, claim_invitation_resend and
-- get_my_expired_invitations as in 20261122120000_staff_invitations.sql; check_new_user and add_user as in
-- 20261206150000_no_reactivation_from_add_user.sql) and drops get_admin_invitations and cancelled_invitation_role.
-- No table or row was changed by the migration, so nothing else is undone: invitations, cancellations and
-- re-invites already recorded stay as they are (an Admin re-invited meanwhile keeps their new invitation).
-- Redeploy the earlier add-user and cancel-invitation Edge Functions FIRST (the new add-user calls
-- cancelled_invitation_role), and the earlier website.
--
-- Then: delete from supabase_migrations.schema_migrations where version = '20261230130000';

begin;

drop function public.get_admin_invitations();
drop function public.cancelled_invitation_role(uuid);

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
    raise exception 'Admins are managed separately' using errcode = '42501', hint = 'admin-managed-separately';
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
  if p_user_id = public.super_admin_id() and not public.is_super_admin() then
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
    select i.user_id, p.full_name, u.email::text,
           case when exists (select 1 from public.user_roles r where r.user_id = i.user_id and r.role = 'admin') then 'admin' else 'staff' end,
           i.sent_at, i.sent_at + public.invitation_lifetime()
    from public.user_invitations i
    join public.profiles p on p.id = i.user_id and p.deleted_at is null
    join auth.users u on u.id = i.user_id and u.deleted_at is null and (u.banned_until is null or u.banned_until <= pg_catalog.now())
    where i.organization_id = public.current_organization_id()
      and public.invitation_pending(i)
      and i.cancelled_at is null
      and pg_catalog.now() >= i.sent_at + public.invitation_lifetime()
      and case
        when i.sent_by is not null and public.is_active_admin(i.sent_by) then i.sent_by = me
        when chief_active then chief = me
        else true -- No active sender or Super Admin: every active Admin (the caller is one).
      end
    order by i.sent_at, i.user_id;
end;
$$;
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
alter function public.cancel_invitation(uuid) owner to postgres;
alter function public.claim_invitation_resend(uuid) owner to postgres;
alter function public.get_my_expired_invitations() owner to postgres;
alter function public.check_new_user(text, text, text, text, text, text[]) owner to postgres;
alter function public.add_user(uuid, text, text, text, text, text, text[]) owner to postgres;

notify pgrst, 'reload schema';

commit;
