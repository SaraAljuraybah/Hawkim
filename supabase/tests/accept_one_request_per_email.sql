-- Tests for 20261206120000_accept_one_request_per_email.sql: a request can't be accepted when another request with
-- the same email (ignoring case and surrounding spaces) is already accepted, or when an active profile has that
-- email (same comparison); get_access_request's account_exists says so first. Gmail-style variants stay different.
-- Only for a disposable LOCAL database with every migration applied; never the shared project. Everything is
-- rolled back.
begin;
set local plpgsql.check_asserts = on;

create function pg_temp.expect_error(p_sql text, p_state text, p_message text default null) returns void
language plpgsql as $$
declare v_rejected boolean := false;
begin
  begin execute p_sql;
  exception when others then
    if sqlstate <> p_state or (p_message is not null and sqlerrm <> p_message) then raise; end if;
    v_rejected := true;
  end;
  assert v_rejected, 'Expected ' || p_state || coalesce(' ' || p_message, '') || ' from ' || p_sql;
end;
$$;
create function pg_temp.accept(p_id uuid, p_user uuid) returns void language sql as $$
  select public.accept_access_request(p_id, repeat('a', 64), p_user, null);
$$;
create function pg_temp.refused(p_id uuid, p_user uuid) returns void language plpgsql as $$
begin
  perform pg_temp.expect_error(format('select pg_temp.accept(%L, %L)', p_id, p_user), 'P0001', 'email_in_use');
end;
$$;
create function pg_temp.account_exists(p_id uuid) returns boolean language sql as $$
  select g.account_exists from public.get_access_request(p_id, repeat('a', 64)) g;
$$;
grant execute on function pg_temp.expect_error(text, text, text), pg_temp.accept(uuid, uuid), pg_temp.refused(uuid, uuid),
  pg_temp.account_exists(uuid) to public;

-- Requests stored directly with old dates, so the one-email-per-request indexes leave them out: the live table
-- can hold an email more than once from before 20261202130000.
insert into public.access_requests (id, organization, contact_name, email, phone, approx_users, status, review_token_hash, review_expires_at, created_at)
values
  -- The same email twice, the second with another case and spaces.
  ('9e000000-0000-4000-8000-0000000000a1', 'AO First Pharma', 'First Admin', 'ao-dup@test.invalid', '+966500000001', 10, 'pending', repeat('a', 64), now() + interval '1 day', '2026-11-01 10:00+00'),
  ('9e000000-0000-4000-8000-0000000000a2', 'AO Second Pharma', 'Second Admin', '  AO-Dup@Test.Invalid ', '+966500000002', 10, 'pending', repeat('a', 64), now() + interval '1 day', '2026-11-02 10:00+00'),
  -- A Gmail-style variant of the first email: a different email.
  ('9e000000-0000-4000-8000-0000000000a3', 'AO Variant Pharma', 'Variant Admin', 'ao-dup+second@test.invalid', '+966500000003', 10, 'pending', repeat('a', 64), now() + interval '1 day', '2026-11-03 10:00+00'),
  -- A rejected request doesn't block a later one with its email.
  ('9e000000-0000-4000-8000-0000000000a4', 'AO Rejected Pharma', 'Rejected Admin', 'ao-rejected@test.invalid', '+966500000004', 10, 'rejected', repeat('a', 64), now() + interval '1 day', '2026-11-04 10:00+00'),
  ('9e000000-0000-4000-8000-0000000000a5', 'AO After Rejected Pharma', 'After Admin', 'ao-rejected@test.invalid', '+966500000005', 10, 'pending', repeat('a', 64), now() + interval '1 day', '2026-11-05 10:00+00'),
  -- For the active-profile check on its own.
  ('9e000000-0000-4000-8000-0000000000a6', 'AO Profile Pharma', 'Profile Admin', 'AO-Profile@Test.Invalid', '+966500000006', 10, 'pending', repeat('a', 64), now() + interval '1 day', '2026-11-06 10:00+00'),
  ('9e000000-0000-4000-8000-0000000000a7', 'AO Profile Two Pharma', 'Profile Two Admin', 'ao-profile@test.invalid', '+966500000007', 10, 'pending', repeat('a', 64), now() + interval '1 day', '2026-11-07 10:00+00');
insert into auth.users (id, email, aud, role) values
  ('9e000000-0000-4000-8000-000000000001', 'ao-dup@test.invalid', 'authenticated', 'authenticated'),
  ('9e000000-0000-4000-8000-000000000002', 'ao-dup-second@test.invalid', 'authenticated', 'authenticated'),
  ('9e000000-0000-4000-8000-000000000003', 'ao-dup+second@test.invalid', 'authenticated', 'authenticated'),
  ('9e000000-0000-4000-8000-000000000005', 'ao-rejected@test.invalid', 'authenticated', 'authenticated'),
  ('9e000000-0000-4000-8000-000000000006', 'ao-profile-upper@test.invalid', 'authenticated', 'authenticated'),
  ('9e000000-0000-4000-8000-000000000007', 'ao-profile@test.invalid', 'authenticated', 'authenticated');

set local role service_role;

do $$
declare
  first_request constant uuid := '9e000000-0000-4000-8000-0000000000a1';
  second_request constant uuid := '9e000000-0000-4000-8000-0000000000a2';
  organizations_before bigint;
begin
  -- ---------- Before anything is accepted ----------
  assert not pg_temp.account_exists(first_request), 'no account yet';
  assert not pg_temp.account_exists(second_request), 'a pending request with the same email doesn''t count';

  -- ---------- The first request is accepted ----------
  perform pg_temp.accept(first_request, '9e000000-0000-4000-8000-000000000001');
  assert (select status = 'accepted' from public.access_requests where id = first_request), 'first accepted';

  -- ---------- The second request with the same email is refused, nothing created ----------
  assert pg_temp.account_exists(second_request), 'the review page shows the email is in use';
  organizations_before := (select count(*) from public.organizations);
  perform pg_temp.refused(second_request, '9e000000-0000-4000-8000-000000000002');
  assert (select status = 'pending' and organization_id is null and user_id is null from public.access_requests where id = second_request), 'still pending';
  assert (select count(*) from public.organizations) = organizations_before, 'no organization created';
  assert not exists (select 1 from public.profiles where id = '9e000000-0000-4000-8000-000000000002'), 'no profile created';

  -- Still refused once the first Super Admin's profile is deleted: the accepted request is enough.
  update public.profiles set deleted_at = now() where id = '9e000000-0000-4000-8000-000000000001';
  assert pg_temp.account_exists(second_request), 'still shown after the profile is deleted';
  perform pg_temp.refused(second_request, '9e000000-0000-4000-8000-000000000002');

  -- ---------- A Gmail-style variant is a different email ----------
  assert not pg_temp.account_exists('9e000000-0000-4000-8000-0000000000a3'), 'variant: no account';
  perform pg_temp.accept('9e000000-0000-4000-8000-0000000000a3', '9e000000-0000-4000-8000-000000000003');
  assert (select status = 'accepted' from public.access_requests where id = '9e000000-0000-4000-8000-0000000000a3'), 'variant accepted';

  -- ---------- A rejected request with the same email doesn't block ----------
  assert not pg_temp.account_exists('9e000000-0000-4000-8000-0000000000a5'), 'rejected doesn''t count';
  perform pg_temp.accept('9e000000-0000-4000-8000-0000000000a5', '9e000000-0000-4000-8000-000000000005');
  assert (select status = 'accepted' from public.access_requests where id = '9e000000-0000-4000-8000-0000000000a5'), 'accepted after a rejected one';

  -- ---------- The active-profile check ignores case and spaces ----------
  -- The profile keeps the request's stored email (upper case); its request is then marked rejected (test data
  -- only) so that only the profile check can refuse the next one.
  perform pg_temp.accept('9e000000-0000-4000-8000-0000000000a6', '9e000000-0000-4000-8000-000000000006');
  assert (select email = 'AO-Profile@Test.Invalid' from public.profiles where id = '9e000000-0000-4000-8000-000000000006'), 'profile email as stored';
  update public.access_requests set status = 'rejected' where id = '9e000000-0000-4000-8000-0000000000a6';
  assert pg_temp.account_exists('9e000000-0000-4000-8000-0000000000a7'), 'profile shown, ignoring case';
  perform pg_temp.refused('9e000000-0000-4000-8000-0000000000a7', '9e000000-0000-4000-8000-000000000007');
  -- A deactivated profile still counts (20261206130000, tests/email_registered.sql).
  update public.profiles set deleted_at = now() where id = '9e000000-0000-4000-8000-000000000006';
  assert pg_temp.account_exists('9e000000-0000-4000-8000-0000000000a7'), 'deactivated profile still counts';
  perform pg_temp.refused('9e000000-0000-4000-8000-0000000000a7', '9e000000-0000-4000-8000-000000000007');
end;
$$;

reset role;

do $$
begin
  -- ---------- Definitions and grants unchanged ----------
  assert (select p.prosecdef and p.proconfig = array['search_path=""'] and p.proowner = 'postgres'::regrole
          from pg_proc p where p.oid = 'public.accept_access_request(uuid, text, uuid, text)'::regprocedure), 'accept definition';
  assert (select p.prosecdef and p.proconfig = array['search_path=""'] and p.proowner = 'postgres'::regrole
          from pg_proc p where p.oid = 'public.get_access_request(uuid, text)'::regprocedure), 'get definition';
  assert has_function_privilege('service_role', 'public.accept_access_request(uuid, text, uuid, text)', 'execute'), 'accept: service_role';
  assert not has_function_privilege('authenticated', 'public.accept_access_request(uuid, text, uuid, text)', 'execute'), 'accept: authenticated';
  assert not has_function_privilege('anon', 'public.accept_access_request(uuid, text, uuid, text)', 'execute'), 'accept: anon';
  assert has_function_privilege('service_role', 'public.get_access_request(uuid, text)', 'execute'), 'get: service_role';
  assert not has_function_privilege('anon', 'public.get_access_request(uuid, text)', 'execute'), 'get: anon';
end;
$$;

rollback;
