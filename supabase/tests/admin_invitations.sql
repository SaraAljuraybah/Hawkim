-- Tests for 20261230130000_admin_invitations.sql: the Admins page's Sent Invitations (get_admin_invitations),
-- Resend and Cancel of an Admin's invitation (the Super Admin only, never the Super Admin's own), expired Admin
-- invitations notified to the Super Admin, re-inviting a cancelled Admin through Add Admin
-- (cancelled_invitation_role, check_new_user, add_user), staff invitations unchanged, and isolation between
-- organizations. Every call is made as the API would make it (role authenticated, the caller's id in the JWT claims).
-- Only for a disposable LOCAL database with every migration and the seed applied. Everything is rolled back.
begin;
set local plpgsql.check_asserts = on;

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
-- The caller's Admins Sent Invitations rows, as "id:expired:cancelled".
create function pg_temp.listed() returns text[]
language sql as $$
  select coalesce(array_agg(s.user_id::text || ':' || s.expired || ':' || s.cancelled order by s.user_id), '{}') from public.get_admin_invitations() s
$$;
create function pg_temp.staff_listed() returns text[]
language sql as $$
  select coalesce(array_agg(s.user_id::text order by s.user_id), '{}') from public.get_staff_invitations() s
$$;
create function pg_temp.notified() returns text[]
language sql as $$
  select coalesce(array_agg(n.user_id::text order by n.user_id), '{}') from public.get_my_expired_invitations() n
$$;
-- Makes the person's current link 25 hours old (as the owner), sent by p_by.
create function pg_temp.age(p_user uuid, p_by uuid) returns void
language plpgsql security definer as $$
begin
  update public.user_invitations set sent_at = now() - interval '25 hours', sent_by = p_by where user_id = p_user;
end;
$$;
grant execute on function pg_temp.expect_error(text, text, text), pg_temp.act_as(uuid), pg_temp.as_owner(),
  pg_temp.listed(), pg_temp.staff_listed(), pg_temp.notified(), pg_temp.age(uuid, uuid) to public;

-- MedCare (the seed's organization): 1 the Super Admin, 2 an Admin, 3 and 4 invited Admins, 5 and 6 invited staff.
-- Other: 7 its Super Admin, 8 its invited Admin.
insert into auth.users (id, email, aud, role)
select ('9e300000-0000-4000-8000-' || lpad(n::text, 12, '0'))::uuid, 'ai-' || n || '@test.invalid', 'authenticated', 'authenticated'
from generate_series(1, 8) n;
insert into public.profiles (id, full_name, email, initials, department_id, phone, "position")
select ('9e300000-0000-4000-8000-' || lpad(n::text, 12, '0'))::uuid, 'AI Person ' || n, 'ai-' || n || '@test.invalid', 'AP',
       case when n <= 4 then null else 'pharmacovigilance' end, '+96651234570' || n, case when n <= 4 then null else 'Officer' end
from generate_series(1, 6) n;
insert into public.user_roles (user_id, role)
select ('9e300000-0000-4000-8000-' || lpad(n::text, 12, '0'))::uuid, case when n <= 4 then 'admin' else 'author' end::public.app_role
from generate_series(1, 6) n;

insert into public.organizations (id, name) values ('9e300000-0000-4000-8000-0000000000aa', 'AI Other');
insert into public.profiles (id, full_name, email, initials, department_id, phone, "position", organization_id) values
  ('9e300000-0000-4000-8000-000000000007', 'AI Other Admin', 'ai-7@test.invalid', 'OA', null, '+966512345707', null, '9e300000-0000-4000-8000-0000000000aa'),
  ('9e300000-0000-4000-8000-000000000008', 'AI Other Invited', 'ai-8@test.invalid', 'OI', null, '+966512345708', null, '9e300000-0000-4000-8000-0000000000aa');
insert into public.user_roles (user_id, role) values
  ('9e300000-0000-4000-8000-000000000007', 'admin'), ('9e300000-0000-4000-8000-000000000008', 'admin');
update public.organizations set super_admin_id = '9e300000-0000-4000-8000-000000000001'
where id = (select organization_id from public.profiles where id = '9e300000-0000-4000-8000-000000000001');
update public.organizations set super_admin_id = '9e300000-0000-4000-8000-000000000007' where id = '9e300000-0000-4000-8000-0000000000aa';
set constraints all immediate;
set constraints all deferred;

do $$
declare
  chief constant uuid := '9e300000-0000-4000-8000-000000000001';
  admin constant uuid := '9e300000-0000-4000-8000-000000000002';
  a3 constant uuid := '9e300000-0000-4000-8000-000000000003';
  a4 constant uuid := '9e300000-0000-4000-8000-000000000004';
  s5 constant uuid := '9e300000-0000-4000-8000-000000000005';
  s6 constant uuid := '9e300000-0000-4000-8000-000000000006';
  other_chief constant uuid := '9e300000-0000-4000-8000-000000000007';
  other_invited constant uuid := '9e300000-0000-4000-8000-000000000008';
  v_result jsonb;
  v_row public.user_invitations;
begin
  -- ---------- Grants ----------
  assert not has_function_privilege('anon', 'public.get_admin_invitations()', 'execute');
  assert not has_function_privilege('anon', 'public.cancelled_invitation_role(uuid)', 'execute');
  assert has_function_privilege('authenticated', 'public.get_admin_invitations()', 'execute');
  assert has_function_privilege('authenticated', 'public.cancelled_invitation_role(uuid)', 'execute');
  assert not has_function_privilege('service_role', 'public.get_admin_invitations()', 'execute');

  -- ---------- Sending (as any Admin, as Add Admin does) ----------
  perform pg_temp.act_as(admin);
  perform public.record_invitation_sent(a3, gen_random_uuid());
  perform public.record_invitation_sent(a4, gen_random_uuid());
  perform public.record_invitation_sent(s5, gen_random_uuid());
  perform public.record_invitation_sent(s6, gen_random_uuid());
  perform pg_temp.act_as(other_chief);
  perform public.record_invitation_sent(other_invited, gen_random_uuid());

  -- ---------- Sent Invitations: Admins only, any active Admin, this organization only ----------
  perform pg_temp.act_as(admin);
  assert pg_temp.listed() = array[a3 || ':false:false', a4 || ':false:false'], 'a regular Admin sees the invited Admins: ' || pg_temp.listed()::text;
  assert pg_temp.staff_listed() = array[s5::text, s6::text], 'staff invitations stay on Staff, and never Admins';
  perform pg_temp.act_as(chief);
  assert pg_temp.listed() = array[a3 || ':false:false', a4 || ':false:false'], 'the Super Admin sees the same';
  perform pg_temp.act_as(other_chief);
  assert pg_temp.listed() = array[other_invited || ':false:false'], 'the other organization sees only its own';
  perform pg_temp.act_as(s5);
  perform pg_temp.expect_error('select public.get_admin_invitations()', '42501', 'forbidden');

  -- ---------- Resend: the Super Admin only, for an Admin ----------
  perform pg_temp.as_owner();
  perform pg_temp.age(a3, admin);
  perform pg_temp.age(s6, admin);
  perform pg_temp.act_as(admin);
  perform pg_temp.expect_error(format('select public.claim_invitation_resend(%L)', a3), '42501', 'super-admin-required');
  perform pg_temp.as_owner();
  assert (select sent_by from public.user_invitations where user_id = a3) = admin, 'a refused resend changes nothing';
  perform pg_temp.act_as(admin);
  v_result := public.claim_invitation_resend(s6);
  assert v_result ? 'linkRef', 'a regular Admin still resends a staff invitation';
  perform pg_temp.act_as(chief);
  v_result := public.claim_invitation_resend(a3);
  assert v_result ->> 'email' = 'ai-3@test.invalid', 'the Super Admin resends an Admin invitation';
  perform pg_temp.as_owner();
  select * into v_row from public.user_invitations where user_id = a3;
  assert v_row.sent_by = chief and v_row.previous_sent_by = admin, 'the resend is recorded as the Super Admin''s';
  perform pg_temp.act_as(other_chief);
  perform pg_temp.expect_error(format('select public.claim_invitation_resend(%L)', a3), 'P0002', 'not-found');

  -- ---------- Bell: an expired Admin invitation goes to the Super Admin, never the sender ----------
  perform pg_temp.as_owner();
  perform pg_temp.age(a3, admin);
  perform pg_temp.age(s6, admin);
  perform pg_temp.act_as(admin);
  assert pg_temp.notified() = array[s6::text], 'the sender of an expired staff invitation is notified, not of an Admin''s: ' || pg_temp.notified()::text;
  perform pg_temp.act_as(chief);
  assert pg_temp.notified() = array[a3::text], 'the Super Admin is notified of the expired Admin invitation: ' || pg_temp.notified()::text;
  perform pg_temp.act_as(admin);
  assert pg_temp.listed() = array[a3 || ':true:false', a4 || ':false:false'], 'expired is the database''s verdict';

  -- ---------- Cancel: the Super Admin only, never the Super Admin's own ----------
  perform pg_temp.act_as(admin);
  perform pg_temp.expect_error(format('select public.cancel_invitation(%L)', a4), '42501', 'super-admin-required');
  perform pg_temp.as_owner();
  assert (select cancelled_at from public.user_invitations where user_id = a4) is null, 'a refused cancel changes nothing';
  perform pg_temp.act_as(other_chief);
  perform pg_temp.expect_error(format('select public.cancel_invitation(%L)', a4), 'P0002', 'not-found');
  perform pg_temp.act_as(chief);
  v_result := public.cancel_invitation(a4);
  assert (v_result ->> 'already')::boolean = false, 'the Super Admin cancels an Admin invitation';
  v_result := public.cancel_invitation(a4);
  assert (v_result ->> 'already')::boolean, 'repeating it is accepted';
  assert pg_temp.listed() = array[a3 || ':true:false', a4 || ':false:true'], 'cancelled: kept, marked cancelled';
  perform pg_temp.as_owner();
  assert exists (select 1 from public.organization_management_audit a where a.action = 'invitation-cancelled' and a.entity_id = a4::text
    and a.actor_id = chief), 'the cancellation is audited';
  -- The Super Admin's own invitation (an old one, still recorded as waiting): never cancelled.
  insert into public.user_invitations (user_id, sent_at, sent_by) values (chief, now(), admin);
  perform pg_temp.act_as(chief);
  perform pg_temp.expect_error(format('select public.cancel_invitation(%L)', chief), '23514', 'super-admin-protected');
  perform pg_temp.act_as(admin);
  perform pg_temp.expect_error(format('select public.cancel_invitation(%L)', chief), '42501', 'super-admin-required');
  perform pg_temp.as_owner();
  assert (select cancelled_at from public.user_invitations where user_id = chief) is null, 'the Super Admin''s invitation stays';
  delete from public.user_invitations where user_id = chief;
  -- Staff are unchanged: any Admin cancels them.
  perform pg_temp.act_as(admin);
  v_result := public.cancel_invitation(s5);
  assert (v_result ->> 'already')::boolean = false, 'a regular Admin still cancels a staff invitation';

  -- ---------- Re-invite: what the add-user Edge Function asks ----------
  perform pg_temp.act_as(admin);
  assert public.cancelled_invitation_role(a4) = 'admin', 'a cancelled Admin';
  assert public.cancelled_invitation_role(s5) = 'staff', 'a cancelled staff member';
  assert public.cancelled_invitation_role(a3) is null, 'a waiting invitation is not cancelled';
  assert public.cancelled_invitation_role(gen_random_uuid()) is null, 'no such person';
  perform pg_temp.act_as(other_chief);
  assert public.cancelled_invitation_role(a4) is null, 'another organization''s person: nothing said';
  perform pg_temp.act_as(s6);
  perform pg_temp.expect_error(format('select public.cancelled_invitation_role(%L)', a4), '42501', 'forbidden');

  -- ---------- Re-invite: Add Admin for a cancelled Admin only, by the Super Admin only ----------
  perform pg_temp.act_as(admin);
  perform pg_temp.expect_error($q$select public.check_new_user('ai-4@test.invalid', 'AI Admin Again', '+966512345799', null, null, array['admin'])$q$,
    '42501', 'super-admin-required');
  perform pg_temp.expect_error(format($q$select public.add_user(%L, 'ai-4@test.invalid', 'X', '+966512345799', null, null, array['admin'])$q$, a4),
    '42501', 'super-admin-required');
  -- add_user checks again itself (here the profile's email differs from the sign-in account's, so check_new_user
  -- doesn't find them).
  perform pg_temp.as_owner();
  update public.profiles set email = 'ai-4-old@test.invalid' where id = a4;
  perform pg_temp.act_as(admin);
  perform pg_temp.expect_error(format($q$select public.add_user(%L, 'ai-4@test.invalid', 'X', '+966512345799', null, null, array['admin'])$q$, a4),
    '42501', 'super-admin-required');
  perform pg_temp.as_owner();
  update public.profiles set email = 'ai-4@test.invalid' where id = a4;
  assert (select full_name from public.profiles where id = a4) = 'AI Person 4', 'a refused re-invite changes nothing';
  assert public.invitation_cancelled(a4), 'still cancelled';
  perform pg_temp.act_as(chief);
  perform public.check_new_user('ai-4@test.invalid', 'AI Admin Again', '+966512345799', null, null, array['admin']);
  perform pg_temp.act_as(admin);
  perform pg_temp.expect_error($q$select public.check_new_user('ai-4@test.invalid', 'X', '+966512345799', 'Officer', 'pharmacovigilance', array['author'])$q$,
    '23514', 'email-taken');
  perform public.check_new_user('ai-5@test.invalid', 'X', '+966512345799', 'Officer', 'pharmacovigilance', array['author']);
  -- Add Admin is the Super Admin's only (20270101130000): a regular Admin is refused before any email is looked up,
  -- so the Add Admin email checks below are the Super Admin's.
  perform pg_temp.expect_error($q$select public.check_new_user('ai-5@test.invalid', 'X', '+966512345799', null, null, array['admin'])$q$,
    '42501', 'super-admin-required');
  perform pg_temp.act_as(chief);
  perform pg_temp.expect_error($q$select public.check_new_user('ai-5@test.invalid', 'X', '+966512345799', null, null, array['admin'])$q$,
    '23514', 'email-taken');
  perform pg_temp.expect_error($q$select public.check_new_user('ai-3@test.invalid', 'X', '+966512345799', null, null, array['admin'])$q$,
    '23514', 'email-taken');
  perform pg_temp.act_as(other_chief);
  perform pg_temp.expect_error($q$select public.check_new_user('ai-4@test.invalid', 'X', '+966512345799', null, null, array['admin'])$q$,
    '23514', 'email-taken');
  -- Add Staff with the cancelled Admin's email, and Add Admin with the cancelled staff member's: refused.
  perform pg_temp.act_as(admin);
  perform pg_temp.expect_error(format($q$select public.add_user(%L, 'ai-4@test.invalid', 'X', '+966512345799', 'Officer', 'pharmacovigilance', array['author'])$q$, a4),
    '23514', 'email-taken');
  perform pg_temp.act_as(chief);
  perform pg_temp.expect_error(format($q$select public.add_user(%L, 'ai-5@test.invalid', 'X', '+966512345799', null, null, array['admin'])$q$, s5),
    '23514', 'email-taken');
  -- The Super Admin, Add Admin with the cancelled Admin's email: the same account and profile, re-invited.
  perform pg_temp.act_as(chief);
  v_result := public.add_user(a4, 'ai-4@test.invalid', 'AI Admin Again', '+966512345799', null, null, array['admin']);
  assert (v_result ->> 'reinvited')::boolean and not (v_result ->> 'reactivated')::boolean, 'reinvited: ' || v_result::text;
  assert v_result ->> 'id' = a4::text;
  perform pg_temp.as_owner();
  assert (select full_name from public.profiles where id = a4) = 'AI Admin Again', 'the details entered are saved';
  assert (select array_agg(role::text) from public.user_roles where user_id = a4) = array['admin'], 'still an Admin, nothing else';
  assert exists (select 1 from public.organization_management_audit a where a.action = 'reinvite-user' and a.entity_id = a4::text
    and a.actor_id = chief and a.details = jsonb_build_object('email', 'ai-4@test.invalid', 'systemAdmin', true)), 'the re-invite is audited';
  -- Still cancelled until the new invitation is recorded as sent; then waiting again.
  perform pg_temp.act_as(admin);
  assert pg_temp.listed() = array[a3 || ':true:false', a4 || ':false:true'], 'still cancelled until sent: ' || pg_temp.listed()::text;
  perform public.record_invitation_sent(a4, gen_random_uuid());
  assert pg_temp.listed() = array[a3 || ':true:false', a4 || ':false:false'], 'waiting again: ' || pg_temp.listed()::text;
  assert public.cancelled_invitation_role(a4) is null, 'no longer cancelled';
  perform pg_temp.act_as(chief);
  perform pg_temp.expect_error($q$select public.check_new_user('ai-4@test.invalid', 'X', '+966512345799', null, null, array['admin'])$q$,
    '23514', 'email-taken');

  -- The staff re-invite still works (Add Staff), by any Admin.
  perform pg_temp.act_as(admin);
  v_result := public.add_user(s5, 'ai-5@test.invalid', 'AI Staff Again', '+966512345798', 'Officer', 'pharmacovigilance', array['author']);
  assert (v_result ->> 'reinvited')::boolean, 'a cancelled staff member is re-invited by Add Staff';
end;
$$;

rollback;
