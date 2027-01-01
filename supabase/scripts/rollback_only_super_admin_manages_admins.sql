-- Undoes supabase/migrations/20270101130000_only_super_admin_manages_admins.sql: check_new_user, update_admin,
-- set_user_email, save_user and update_user_details go back to their bodies before it (any Admin adds and edits
-- regular Admins again, and an Admin's email can be changed again), and assert_can_edit_admin is dropped. Stops before changing anything if a live body is
-- neither the 20270101130000 one nor already the earlier one. Running it again changes nothing.
begin;

do $guard$
declare
  item record;
  live text;
begin
  for item in
    select * from (values
      ('public.check_new_user(text, text, text, text, text, text[])', array['6c6b6e298b2b2e51784c4f0e1a8a4eb7', '7859ba0a0b172521c68e334e05b8f1e1']),
      ('public.update_admin(uuid, text, text)', array['3877d20ab72246abd8f4d9ff62ccb45b', 'fd9b38e9b4c1a4189afaa880b724e820']),
      ('public.set_user_email(uuid, text, boolean)', array['a7310e1b82290cee28d019eeaf6654bb', '999ddcc040357c6435fc0b84a3e14696']),
      ('public.save_user(uuid, text, text, text, text, text[], text, text[])', array['1af41125d695dc990aecaed8801443c4', '83e01b408e0eec3a070cbc140ca91a0e']),
      ('public.update_user_details(uuid, text, text, text)', array['a40f638f40d31bd57b1e95cf704b3a2a', '5fe61516f67782fa7032782feadbda9e'])
    ) v(fn, expected)
  loop
    select md5(btrim(regexp_replace(p.prosrc, '[[:space:]]+', ' ', 'g'))) into live
    from pg_catalog.pg_proc p where p.oid = to_regprocedure(item.fn);
    if live is null or not (live = any (item.expected)) then
      raise exception 'rollback of 20270101130000: the live % differs from the body this was written from (md5 %); nothing was changed. Compare it by hand.',
        item.fn, coalesce(live, 'none: the function is missing');
    end if;
  end loop;
end;
$guard$;

-- ---------- check_new_user ----------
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

-- ---------- update_admin ----------
CREATE OR REPLACE FUNCTION public.update_admin(p_user_id uuid, p_full_name text, p_phone text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  person public.profiles;
  new_name text := btrim(p_full_name);
  new_initials text;
  words text[];
begin
  if not public.can_manage_organization() then
    raise exception 'Administrator required' using errcode = '42501';
  end if;
  perform public.lock_organization_changes(public.current_organization_id());
  select * into person from public.profiles p where p.id = p_user_id and p.organization_id = public.current_organization_id() and p.deleted_at is null for update;
  if not found or not exists (select 1 from public.user_roles r where r.user_id = person.id and r.role = 'admin') then
    raise exception 'Admin not found' using errcode = 'P0002';
  end if;
  perform public.assert_can_change_person(person.id);
  if new_name is null or char_length(new_name) not between 1 and 100 or p_phone is null or p_phone !~ '^\+9665[0-9]{8}$' then
    raise exception 'Invalid admin details' using errcode = '23514', hint = 'invalid';
  end if;
  new_initials := person.initials;
  if new_name is distinct from person.full_name then
    -- Initials as in add_user and save_user.
    words := pg_catalog.regexp_split_to_array(new_name, '\s+');
    new_initials := upper(case
      when pg_catalog.array_length(words, 1) >= 2 then left(words[1], 1) || left(words[pg_catalog.array_length(words, 1)], 1)
      else left(words[1], 2)
    end);
  end if;
  update public.profiles p set full_name = new_name, initials = new_initials, phone = p_phone where p.id = person.id;
  insert into public.organization_management_audit (actor_id, action, entity_id, details)
  values ((select auth.uid()), 'update-admin', person.id::text, jsonb_build_object(
    'nameChanged', new_name is distinct from person.full_name, 'phoneChanged', p_phone is distinct from person.phone));
  return jsonb_build_object('id', person.id, 'name', new_name, 'initials', new_initials, 'phone', p_phone);
end;
$function$;

-- ---------- set_user_email ----------
CREATE OR REPLACE FUNCTION public.set_user_email(p_user_id uuid, p_email text, p_apply boolean)
 RETURNS text
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare person public.profiles;
begin
  if not public.can_manage_organization() then
    raise exception 'Administrator required' using errcode = '42501';
  end if;
  if p_email is null or p_email <> lower(btrim(p_email)) or char_length(p_email) > 254
    or p_email !~ '^[^[:space:]@]+@[^[:space:]@]+[.][^[:space:]@]+$' then
    raise exception 'Invalid user details' using errcode = '23514', hint = 'invalid';
  end if;
  perform public.lock_organization_changes(public.current_organization_id());
  select * into person from public.profiles p where p.id = p_user_id and p.organization_id = public.current_organization_id()
    and (p.deleted_at is null or not exists (select 1 from public.user_roles r where r.user_id = p.id and r.role = 'admin')) for update;
  if not found then
    raise exception 'User not found' using errcode = 'P0002';
  end if;
  perform public.assert_can_change_person(person.id);
  if exists (select 1 from public.profiles p where p.email = p_email and p.deleted_at is null and p.id <> person.id) then
    raise exception 'A user with this email already exists' using errcode = '23514', hint = 'email-taken';
  end if;
  if not coalesce(p_apply, false) then return null; end if;
  if not exists (select 1 from auth.users u where u.id = person.id and lower(u.email) = p_email) then
    raise exception 'Invalid user details' using errcode = '23514', hint = 'invalid';
  end if;
  update public.profiles p set email = p_email where p.id = person.id;
  insert into public.organization_management_audit (actor_id, action, entity_id, details)
  values ((select auth.uid()), 'set-user-email', person.id::text, jsonb_build_object('changed', p_email is distinct from person.email));
  return p_email;
end;
$function$;

-- ---------- save_user ----------
CREATE OR REPLACE FUNCTION public.save_user(p_user_id uuid, p_full_name text, p_phone text, p_position text, p_department_id text, p_roles text[], p_expected_department_id text, p_expected_roles text[])
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  person public.profiles;
  current_roles text[];
  new_roles text[];
  expected_roles text[];
  removed_roles text[];
  quality boolean;
  in_use text[] := '{}';
  used integer;
  removed_positions text[] := '{}';
  saved jsonb;
  system_admin boolean;
  new_department text;
  new_name text := btrim(p_full_name);
  new_initials text;
  words text[];
begin
  if not public.can_manage_organization() then
    raise exception 'Administrator required' using errcode = '42501';
  end if;
  perform public.lock_organization_changes(public.current_organization_id());
  -- Again, under the lock: another admin may have just removed this caller's Admin.
  if not public.can_manage_organization() then
    raise exception 'Administrator required' using errcode = '42501';
  end if;

  select * into person from public.profiles p where p.id = p_user_id and p.organization_id = public.current_organization_id()
    and (p.deleted_at is null or not exists (select 1 from public.user_roles r where r.user_id = p.id and r.role = 'admin')) for update;
  if not found then
    raise exception 'User not found' using errcode = 'P0002';
  end if;

  select coalesce(array_agg(r.role::text order by r.role::text), '{}') into current_roles
  from public.user_roles r where r.user_id = person.id;
  select coalesce(array_agg(distinct x order by x), '{}') into new_roles from unnest(p_roles) x;
  select coalesce(array_agg(distinct x order by x), '{}') into expected_roles from unnest(p_expected_roles) x;
  system_admin := 'admin' = any (new_roles);
  new_department := case when system_admin then person.department_id else p_department_id end;

  if p_roles is null or (not system_admin and p_department_id is null) or not new_roles <@ array['author', 'reviewer', 'approver', 'admin'] then
    raise exception 'Invalid user details' using errcode = '23514', hint = 'invalid';
  end if;
  if person.department_id is distinct from p_expected_department_id or current_roles <> expected_roles then
    -- Not 40001: PostgREST 14 retries SQLSTATE 40001 until it times out.
    raise exception 'User changed; refresh and try again' using errcode = 'P0001', hint = 'conflict';
  end if;

  select coalesce(array_agg(x), '{}') into removed_roles from unnest(current_roles) x where x <> all (new_roles);

  if 'admin' = any (removed_roles) then
    if person.id = (select auth.uid()) then
      raise exception 'You can''t remove your own Admin permission' using errcode = '23514', hint = 'self-admin';
    end if;
    if not exists (
      select 1 from public.user_roles r
      join public.profiles p on p.id = r.user_id and p.deleted_at is null
      join auth.users u on u.id = p.id and u.deleted_at is null and (u.banned_until is null or u.banned_until <= now())
      where r.role = 'admin' and r.user_id <> person.id and r.organization_id = person.organization_id
    ) then
      raise exception 'Hawkim must always have an admin' using errcode = '23514', hint = 'last-admin';
    end if;
  end if;

  -- Deactivated staff: details and permissions can be edited, but never into an Admin.
  if system_admin and person.deleted_at is not null then
    raise exception 'Invalid user details' using errcode = '23514', hint = 'invalid';
  end if;

  if system_admin and cardinality(new_roles) > 1 then
    raise exception 'An admin cannot have any other role' using errcode = '23514', hint = 'admin-exclusive';
  end if;

  if not system_admin then
    select d.is_quality into quality from public.departments d
    where d.id = p_department_id and d.organization_id = person.organization_id
      and d.removed_at is null and d.deletion_job_id is null;
    if not found then
      raise exception 'Department is no longer available' using errcode = '23514', hint = 'department-unavailable';
    end if;
    if 'approver' = any (new_roles) and not quality then
      raise exception 'Approver is only allowed in the Quality department' using errcode = '23514', hint = 'approver-quality';
    end if;
  end if;

  -- Permissions in use (as before).
  if 'author' = any (removed_roles) then
    select count(*) into used from public.sops s
    where s.deleted_at is null and s.status <> 'published'
      and (s.author_id = person.id or public.is_co_author(s.id, person.id));
    if used > 0 then in_use := in_use || ('author:' || used); end if;
  end if;
  if 'reviewer' = any (removed_roles) then
    select count(*) into used from public.sops s
    where s.deleted_at is null and s.status in ('in-review', 'in-approval', 'returned', 'approved')
      and (
        select q.status from public.review_requests q
        where q.sop_id = s.id and q.reviewer_id = person.id
          and q.round_id = (select r.id from public.review_rounds r where r.sop_id = s.id order by r.requested_at desc, r.id desc limit 1)
        order by q.seq desc limit 1
      ) in ('pending', 'accepted', 'completed', 'returned');
    if used > 0 then in_use := in_use || ('reviewer:' || used); end if;
  end if;
  if cardinality(in_use) > 0 then
    raise exception 'Permission in use' using errcode = '23514', hint = 'permission-in-use', detail = array_to_string(in_use, ',');
  end if;

  -- Department transfer restriction, checked with the roles they hold now (before any change below).
  if new_department is distinct from person.department_id and person.department_id is not null then
    perform public.assert_department_transfer_allowed(person.id);
  end if;

  if system_admin then
    -- Name and phone only, with the same rules as update_user_details.
    if new_name is null or char_length(new_name) not between 1 and 100 or p_phone is null or p_phone !~ '^\+9665[0-9]{8}$' then
      raise exception 'Invalid user details' using errcode = '23514', hint = 'invalid';
    end if;
    new_initials := person.initials;
    if new_name is distinct from person.full_name then
      words := pg_catalog.regexp_split_to_array(new_name, '\s+');
      new_initials := upper(case
        when pg_catalog.array_length(words, 1) >= 2 then left(words[1], 1) || left(words[pg_catalog.array_length(words, 1)], 1)
        else left(words[1], 2)
      end);
    end if;
    update public.profiles p set full_name = new_name, initials = new_initials, phone = p_phone where p.id = person.id;
    saved := jsonb_build_object('name', new_name, 'initials', new_initials, 'phone', p_phone, 'position', person."position");
  else
    saved := public.update_user_details(person.id, p_full_name, p_phone, p_position);
  end if;

  -- Removed first and added last: the role triggers read the department and the other roles.
  delete from public.user_roles ur where ur.user_id = person.id and ur.role::text = any (removed_roles);

  if new_department is distinct from person.department_id then
    select coalesce(array_agg(e.title order by e.sort_order, e.title), '{}') into removed_positions
    from public.employee_positions e where e.profile_id = person.id and e.department_id = person.department_id;
    -- Refused by profiles_department_transfer_guard while SOP work is in progress.
    update public.profiles p set department_id = new_department where p.id = person.id;
  end if;

  insert into public.user_roles (user_id, role)
  select person.id, x::public.app_role from unnest(new_roles) x where x <> all (current_roles);

  insert into public.organization_management_audit (actor_id, action, entity_id, details)
  values ((select auth.uid()), 'save-user', person.id::text, jsonb_build_object(
    'departmentBefore', person.department_id, 'departmentAfter', new_department,
    'rolesBefore', to_jsonb(current_roles), 'rolesAfter', to_jsonb(new_roles),
    'positionsInOldDepartment', to_jsonb(removed_positions)
  ));

  return saved || jsonb_build_object('departmentId', new_department, 'permissions', to_jsonb(new_roles));
end;
$function$;

-- ---------- update_user_details ----------
CREATE OR REPLACE FUNCTION public.update_user_details(p_user_id uuid, p_full_name text, p_phone text, p_position text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  person public.profiles;
  new_name text := btrim(p_full_name);
  new_position text := btrim(p_position);
  new_initials text;
  words text[];
  changed text[];
begin
  if not public.can_manage_organization() then
    raise exception 'Administrator required' using errcode = '42501';
  end if;
  if new_name is null or char_length(new_name) not between 1 and 100
    or p_phone is null or p_phone !~ '^\+9665[0-9]{8}$'
    or new_position is null or char_length(new_position) not between 1 and 100 then
    raise exception 'Invalid user details' using errcode = '23514';
  end if;

  -- The same lock as the other organization changes, including set_employee_positions.
  perform public.lock_organization_changes(public.current_organization_id());
  select * into person from public.profiles p where p.id = p_user_id and p.organization_id = public.current_organization_id()
    and (p.deleted_at is null or not exists (select 1 from public.user_roles r where r.user_id = p.id and r.role = 'admin')) for update;
  if not found then
    raise exception 'User not found' using errcode = 'P0002';
  end if;

  -- Initials only follow a new name, worked out as in accept_access_request.
  new_initials := person.initials;
  if new_name is distinct from person.full_name then
    words := pg_catalog.regexp_split_to_array(new_name, '\s+');
    new_initials := upper(case
      when pg_catalog.array_length(words, 1) >= 2 then left(words[1], 1) || left(words[pg_catalog.array_length(words, 1)], 1)
      else left(words[1], 2)
    end);
  end if;

  changed := pg_catalog.array_remove(array[
    case when new_name is distinct from person.full_name then 'name' end,
    case when p_phone is distinct from person.phone then 'phone' end,
    case when new_position is distinct from person."position" then 'position' end
  ], null);

  update public.profiles p
  set full_name = new_name, initials = new_initials, phone = p_phone
  where p.id = person.id;

  -- Separate, because naming position in an update runs the positions trigger even when it's unchanged.
  if new_position is distinct from person."position" then
    update public.profiles p set "position" = new_position where p.id = person.id;
  end if;

  insert into public.organization_management_audit (actor_id, action, entity_id, details)
  values ((select auth.uid()), 'update-user-details', person.id::text, jsonb_build_object('fields', to_jsonb(changed)));

  return jsonb_build_object('name', new_name, 'initials', new_initials, 'phone', p_phone, 'position', new_position);
end;
$function$;

drop function if exists public.assert_can_edit_admin(uuid);

notify pgrst, 'reload schema';

commit;
