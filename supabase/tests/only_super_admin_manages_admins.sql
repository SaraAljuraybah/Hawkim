-- Tests for 20270101130000_only_super_admin_manages_admins.sql: only the Super Admin adds or edits Admins, and no
-- Admin's email is changed. A regular Admin is refused (42501, hint super-admin-required) on every way in:
-- check_new_user / add_user with the Admin permission, and update_admin, set_user_email, save_user and
-- update_user_details on any Admin, their own account included. They manage staff as before. The Super Admin edits
-- every Admin's name and phone (their own included; their account stays protected from others as before), but no
-- Admin's email, not even their own (42501, hint admin-email-locked). Staff emails: as before. An organization
-- without a Super Admin counts as "not the Super Admin": no Admin edits there at all.
-- Every call is made as the API would make it (role authenticated, the caller's id in the JWT claims).
-- Only for a disposable LOCAL database with every migration applied; never the shared project. Rolled back.
-- Run without that migration, the regular Admin's calls succeed and this test fails.
begin;
set local plpgsql.check_asserts = on;

-- Expects the statement to fail with this SQLSTATE and, when given, this hint.
create function pg_temp.expect_error(p_sql text, p_state text, p_hint text default null) returns void
language plpgsql as $$
declare rejected boolean := false; v_hint text;
begin
  begin execute p_sql;
  exception when others then
    get stacked diagnostics v_hint = pg_exception_hint;
    if sqlstate <> p_state then raise; end if;
    if p_hint is not null and v_hint is distinct from p_hint then
      raise exception 'Expected hint % but got % from %', p_hint, v_hint, p_sql;
    end if;
    rejected := true;
  end;
  assert rejected, 'Expected ' || p_state || coalesce(' (' || p_hint || ')', '') || ' from ' || p_sql;
end;
$$;
create function pg_temp.act_as(p_user uuid) returns void
language plpgsql as $$
begin
  perform set_config('role', 'authenticated', true);
  perform set_config('request.jwt.claim.sub', coalesce(p_user::text, ''), true);
end;
$$;
create function pg_temp.as_owner() returns void
language plpgsql as $$
begin
  perform set_config('role', 'postgres', true);
  perform set_config('request.jwt.claim.sub', '', true);
end;
$$;
-- A person's name, phone and email, to see that a refused call changed nothing.
create function pg_temp.details(p_user uuid) returns text
language sql as $$ select full_name || '|' || coalesce(phone, '') || '|' || email from public.profiles where id = p_user $$;
grant execute on function pg_temp.expect_error(text, text, text), pg_temp.act_as(uuid), pg_temp.as_owner(), pg_temp.details(uuid) to public;

-- MedCare (the seed's organization): 1 the Super Admin, 2 and 3 regular Admins, 4 a staff member, 5 and 6 accounts
-- with no profile yet (to add). Another organization without a Super Admin: 7 and 8 its Admins.
insert into auth.users (id, email, aud, role)
select ('9e400000-0000-4000-8000-' || lpad(n::text, 12, '0'))::uuid, 'os-' || n || '@test.invalid', 'authenticated', 'authenticated'
from generate_series(1, 8) n;
insert into public.profiles (id, full_name, email, initials, department_id, phone, "position")
select ('9e400000-0000-4000-8000-' || lpad(n::text, 12, '0'))::uuid, 'OS Person ' || n, 'os-' || n || '@test.invalid', 'OP',
       case when n = 4 then 'pharmacovigilance' end, '+96651234580' || n, case when n = 4 then 'Officer' end
from generate_series(1, 4) n;
insert into public.user_roles (user_id, role)
select ('9e400000-0000-4000-8000-' || lpad(n::text, 12, '0'))::uuid, case when n = 4 then 'author' else 'admin' end::public.app_role
from generate_series(1, 4) n;
update public.organizations set super_admin_id = '9e400000-0000-4000-8000-000000000001'
where id = (select p.organization_id from public.profiles p where p.id = '9e400000-0000-4000-8000-000000000001');
insert into public.organizations (id, name) values ('9e400000-0000-4000-8000-0000000000aa', 'OS No Super Admin');
insert into public.profiles (id, full_name, email, initials, department_id, phone, "position", organization_id)
select ('9e400000-0000-4000-8000-' || lpad(n::text, 12, '0'))::uuid, 'OS Person ' || n, 'os-' || n || '@test.invalid', 'OP',
       null, '+96651234580' || n, null, '9e400000-0000-4000-8000-0000000000aa'
from generate_series(7, 8) n;
insert into public.user_roles (user_id, role)
select ('9e400000-0000-4000-8000-' || lpad(n::text, 12, '0'))::uuid, 'admin' from generate_series(7, 8) n;

do $$
declare
  sa constant uuid := '9e400000-0000-4000-8000-000000000001';
  a2 constant uuid := '9e400000-0000-4000-8000-000000000002';
  a3 constant uuid := '9e400000-0000-4000-8000-000000000003';
  st constant uuid := '9e400000-0000-4000-8000-000000000004';
  fresh5 constant uuid := '9e400000-0000-4000-8000-000000000005';
  fresh6 constant uuid := '9e400000-0000-4000-8000-000000000006';
  b7 constant uuid := '9e400000-0000-4000-8000-000000000007';
  b8 constant uuid := '9e400000-0000-4000-8000-000000000008';
  before_a3 text;
  before_a2 text;
  v_saved jsonb;
begin
  -- ---------- The helper is for these functions only ----------
  assert (select prosecdef from pg_proc where oid = 'public.assert_can_edit_admin(uuid)'::regprocedure), 'security definer';
  assert not has_function_privilege('anon', 'public.assert_can_edit_admin(uuid)', 'execute');
  assert not has_function_privilege('authenticated', 'public.assert_can_edit_admin(uuid)', 'execute');
  assert not has_function_privilege('service_role', 'public.assert_can_edit_admin(uuid)', 'execute');
  -- The changed functions keep their grants.
  assert has_function_privilege('authenticated', 'public.check_new_user(text, text, text, text, text, text[])', 'execute');
  assert has_function_privilege('authenticated', 'public.update_admin(uuid, text, text)', 'execute');
  assert has_function_privilege('authenticated', 'public.set_user_email(uuid, text, boolean)', 'execute');
  assert has_function_privilege('authenticated', 'public.save_user(uuid, text, text, text, text, text[], text, text[])', 'execute');
  assert has_function_privilege('authenticated', 'public.update_user_details(uuid, text, text, text)', 'execute');
  assert not has_function_privilege('anon', 'public.update_admin(uuid, text, text)', 'execute');

  -- ---------- A regular Admin: no Add Admin ----------
  perform pg_temp.act_as(a2);
  assert public.can_manage_organization() and not coalesce(public.is_super_admin(), false);
  perform pg_temp.expect_error($q$select public.check_new_user('os-5@test.invalid', 'New Admin', '+966512345805', null, null, array['admin'])$q$,
    '42501', 'super-admin-required');
  -- Refused first, even with details that are otherwise wrong (nothing about the email is looked up).
  perform pg_temp.expect_error($q$select public.check_new_user('os-2@test.invalid', 'X', 'bad', null, null, array['admin', 'author'])$q$,
    '42501', 'super-admin-required');
  perform pg_temp.expect_error(format($q$select public.add_user(%L, 'os-5@test.invalid', 'New Admin', '+966512345805', null, null, array['admin'])$q$, fresh5),
    '42501', 'super-admin-required');
  perform pg_temp.as_owner();
  assert not exists (select 1 from public.profiles where id = fresh5), 'A refused Add Admin adds nothing';
  assert not exists (select 1 from public.user_roles where user_id = fresh5);

  -- ---------- A regular Admin: no edits of another Admin, by any way in ----------
  before_a3 := pg_temp.details(a3);
  perform pg_temp.act_as(a2);
  perform pg_temp.expect_error(format('select public.update_admin(%L, %L, %L)', a3, 'Renamed', '+966512345899'), '42501', 'super-admin-required');
  perform pg_temp.expect_error(format('select public.set_user_email(%L, %L, false)', a3, 'os-3-new@test.invalid'), '42501', 'super-admin-required');
  perform pg_temp.expect_error(format('select public.set_user_email(%L, %L, true)', a3, 'os-3-new@test.invalid'), '42501', 'super-admin-required');
  perform pg_temp.expect_error(format('select public.save_user(%L, %L, %L, null, null, array[''admin''], null, array[''admin''])',
    a3, 'Renamed', '+966512345899'), '42501', 'super-admin-required');
  perform pg_temp.expect_error(format('select public.update_user_details(%L, %L, %L, %L)', a3, 'Renamed', '+966512345899', 'Officer'),
    '42501', 'super-admin-required');
  perform pg_temp.as_owner();
  assert pg_temp.details(a3) = before_a3, 'Refused edits changed nothing: ' || pg_temp.details(a3);

  -- The Super Admin's account: refused as before (super-admin-protected, checked first).
  perform pg_temp.act_as(a2);
  perform pg_temp.expect_error(format('select public.update_admin(%L, %L, %L)', sa, 'Hijacked', '+966512345899'), '42501', 'super-admin-protected');
  perform pg_temp.expect_error(format('select public.set_user_email(%L, %L, false)', sa, 'evil@test.invalid'), '42501', 'super-admin-protected');

  -- ---------- A regular Admin: not their own account either ----------
  perform pg_temp.as_owner();
  before_a2 := pg_temp.details(a2);
  perform pg_temp.act_as(a2);
  perform pg_temp.expect_error(format('select public.update_admin(%L, %L, %L)', a2, 'Renamed', '+966512345899'), '42501', 'super-admin-required');
  perform pg_temp.expect_error(format('select public.set_user_email(%L, %L, false)', a2, 'os-2-new@test.invalid'), '42501', 'super-admin-required');
  perform pg_temp.expect_error(format('select public.save_user(%L, %L, %L, null, null, array[''admin''], null, array[''admin''])',
    a2, 'Renamed', '+966512345899'), '42501', 'super-admin-required');
  perform pg_temp.expect_error(format('select public.update_user_details(%L, %L, %L, %L)', a2, 'Renamed', '+966512345899', 'Officer'),
    '42501', 'super-admin-required');
  perform pg_temp.as_owner();
  assert pg_temp.details(a2) = before_a2, 'Refused own edits changed nothing: ' || pg_temp.details(a2);

  -- ---------- A regular Admin: staff, as before ----------
  perform pg_temp.act_as(a2);
  perform public.check_new_user('os-6@test.invalid', 'New Staff', '+966512345806', 'Officer', 'pharmacovigilance', array['author']);
  v_saved := public.add_user(fresh6, 'os-6@test.invalid', 'New Staff', '+966512345806', 'Officer', 'pharmacovigilance', array['author']);
  assert v_saved->>'id' = fresh6::text, 'A regular Admin adds staff: ' || v_saved::text;
  perform public.update_user_details(st, 'OS Staff Renamed', '+966512345814', 'Senior Officer');
  perform public.save_user(st, 'OS Staff Renamed', '+966512345814', 'Senior Officer', 'pharmacovigilance', array['author', 'reviewer'],
    'pharmacovigilance', array['author']);
  assert public.set_user_email(st, 'os-4-new@test.invalid', false) is null, 'A regular Admin changes a staff member''s email';
  perform pg_temp.as_owner();
  assert (select array_agg(role::text order by role::text) from public.user_roles where user_id = st) = array['author', 'reviewer'],
    'A regular Admin changes staff permissions';

  -- ---------- The Super Admin: adds and edits Admins ----------
  perform pg_temp.act_as(sa);
  perform public.check_new_user('os-5@test.invalid', 'New Admin', '+966512345805', null, null, array['admin']);
  v_saved := public.add_user(fresh5, 'os-5@test.invalid', 'New Admin', '+966512345805', null, null, array['admin']);
  assert v_saved->'permissions' = '["admin"]'::jsonb, 'The Super Admin adds an Admin: ' || v_saved::text;
  v_saved := public.update_admin(a3, 'OS Admin Three', '+966512345813');
  assert v_saved->>'name' = 'OS Admin Three', 'The Super Admin edits a regular Admin';
  perform public.save_user(a3, 'OS Admin Three Again', '+966512345813', null, null, array['admin'], null, array['admin']);
  -- Their own name and phone too.
  v_saved := public.update_admin(sa, 'OS Chief', '+966512345811');
  assert v_saved->>'name' = 'OS Chief' and v_saved->>'phone' = '+966512345811', 'The Super Admin edits their own account';
  perform pg_temp.as_owner();
  assert (select full_name from public.profiles where id = a3) = 'OS Admin Three Again', 'The Super Admin''s Staff save on an Admin';
  assert (select array_agg(role::text) from public.user_roles where user_id = a3) = array['admin'], 'Editing never changes a role';

  -- ---------- No Admin's email is changed, not even by the Super Admin ----------
  perform pg_temp.as_owner();
  update auth.users set email = 'os-3-new@test.invalid' where id = a3;  -- as if update-user-email had gone ahead
  perform pg_temp.act_as(sa);
  perform pg_temp.expect_error(format('select public.set_user_email(%L, %L, false)', a3, 'os-3-new@test.invalid'), '42501', 'admin-email-locked');
  perform pg_temp.expect_error(format('select public.set_user_email(%L, %L, true)', a3, 'os-3-new@test.invalid'), '42501', 'admin-email-locked');
  perform pg_temp.expect_error(format('select public.set_user_email(%L, %L, false)', sa, 'os-1-new@test.invalid'), '42501', 'admin-email-locked');
  perform pg_temp.expect_error(format('select public.set_user_email(%L, %L, false)', fresh5, 'os-5-new@test.invalid'), '42501', 'admin-email-locked');
  -- Even the same email (nothing to change) is refused: the Admin's email is not the Edit form's to send.
  perform pg_temp.expect_error(format('select public.set_user_email(%L, %L, false)', a3, 'os-3@test.invalid'), '42501', 'admin-email-locked');
  -- A staff member's email: as before.
  assert public.set_user_email(st, 'os-4-other@test.invalid', false) is null, 'The Super Admin changes a staff member''s email';
  perform pg_temp.as_owner();
  assert (select email from public.profiles where id = a3) = 'os-3@test.invalid', 'A locked email stays';
  assert (select email from public.profiles where id = sa) = 'os-1@test.invalid', 'The Super Admin''s email stays';

  -- ---------- Staff (not an Admin): refused as before ----------
  perform pg_temp.act_as(st);
  perform pg_temp.expect_error(format('select public.update_admin(%L, %L, %L)', a3, 'X', '+966512345899'), '42501');
  perform pg_temp.expect_error($q$select public.check_new_user('os-9@test.invalid', 'X', '+966512345809', null, null, array['admin'])$q$, '42501');

  -- ---------- An organization without a Super Admin: no Admin edits at all ----------
  perform pg_temp.as_owner();
  assert (select super_admin_id from public.organizations where id = '9e400000-0000-4000-8000-0000000000aa') is null;
  perform pg_temp.act_as(b7);
  assert public.is_super_admin() is null, 'No Super Admin: is_super_admin() is null';
  perform pg_temp.expect_error($q$select public.check_new_user('os-9@test.invalid', 'X', '+966512345809', null, null, array['admin'])$q$,
    '42501', 'super-admin-required');
  perform pg_temp.expect_error(format('select public.update_admin(%L, %L, %L)', b8, 'Renamed', '+966512345899'), '42501', 'super-admin-required');
  perform pg_temp.expect_error(format('select public.update_admin(%L, %L, %L)', b7, 'Renamed', '+966512345899'), '42501', 'super-admin-required');
  perform pg_temp.expect_error(format('select public.set_user_email(%L, %L, false)', b7, 'os-7-new@test.invalid'), '42501', 'super-admin-required');
  -- Nor another organization's Admin (not found there, as before).
  perform pg_temp.expect_error(format('select public.update_admin(%L, %L, %L)', a3, 'X', '+966512345899'), 'P0002');
end;
$$;

rollback;
