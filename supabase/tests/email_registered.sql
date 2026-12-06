-- Tests for 20261206130000_email_registered.sql: Request Hawkim refuses (email_registered), and Accept refuses
-- again (email_in_use), an email that already belongs to an account: a Super Admin, an Admin or a staff member,
-- in any organization, active or deactivated, ignoring case and surrounding spaces.
-- Only for a disposable LOCAL database with every migration applied; never the shared project. Everything is
-- rolled back. MedCare's rows are only read, never changed.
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
create function pg_temp.submit(p_organization text, p_email text) returns uuid language sql as $$
  select public.submit_access_request(p_organization, 'Request Person', null, p_email, '+966500000000', 10, null, repeat('a', 64),
    'info@organization.test', 'King Fahd Road, Riyadh', null, null, 'A test organization.');
$$;
create function pg_temp.registered(p_organization text, p_email text) returns void language plpgsql as $$
begin
  perform pg_temp.expect_error(format('select pg_temp.submit(%L, %L)', p_organization, p_email), 'P0001', 'email_registered');
end;
$$;
grant execute on function pg_temp.expect_error(text, text, text), pg_temp.submit(text, text), pg_temp.registered(text, text) to public;

-- A new organization (from Request Hawkim) with its Super Admin, and a staff member in it.
insert into auth.users (id, email, aud, role) values
  ('9f000000-0000-4000-8000-000000000001', 'er-super@test.invalid', 'authenticated', 'authenticated'),
  ('9f000000-0000-4000-8000-000000000002', 'er-staff@test.invalid', 'authenticated', 'authenticated'),
  ('9f000000-0000-4000-8000-000000000003', 'er-later@test.invalid', 'authenticated', 'authenticated');
insert into public.access_requests (id, organization, contact_name, email, phone, approx_users, review_token_hash, review_expires_at, created_at)
values
  ('9f000000-0000-4000-8000-0000000000a1', 'ER Pharma', 'ER Super', 'er-super@test.invalid', '+966500000031', 10, repeat('a', 64), now() + interval '1 day', '2026-11-01 10:00+00'),
  -- A request sent before the staff member was added (old date: the one-email index leaves it out).
  ('9f000000-0000-4000-8000-0000000000a2', 'ER Staff Pharma', 'ER Staff', ' ER-Staff@Test.Invalid ', '+966500000032', 10, repeat('a', 64), now() + interval '1 day', '2026-11-02 10:00+00');
set local role service_role;
select public.accept_access_request('9f000000-0000-4000-8000-0000000000a1', repeat('a', 64), '9f000000-0000-4000-8000-000000000001', null);
reset role;
insert into public.profiles (id, full_name, email, initials, department_id, phone, "position", organization_id)
select '9f000000-0000-4000-8000-000000000002', 'ER Staff', 'er-staff@test.invalid', 'ES', d.id, '+966500000032', 'Officer', d.organization_id
from public.departments d join public.profiles a on a.organization_id = d.organization_id
where a.id = '9f000000-0000-4000-8000-000000000001' and d.system_key = 'pharmacovigilance';
insert into public.user_roles (user_id, role) values ('9f000000-0000-4000-8000-000000000002', 'author');

set local role service_role;

do $$
declare
  medcare_email text := (select p.email from public.profiles p join public.organizations o on o.id = p.organization_id
                         where o.access_request_id is null order by p.id limit 1);
begin
  -- ---------- Request Hawkim: refused with email_registered, nothing stored ----------
  -- The Super Admin's and a staff member's email, ignoring case and spaces.
  perform pg_temp.registered('ER Two Pharma', 'er-super@test.invalid');
  perform pg_temp.registered('ER Two Pharma', '  ER-SUPER@test.INVALID ');
  perform pg_temp.registered('ER Two Pharma', 'er-staff@test.invalid');
  -- Another organization's person (MedCare's, only read), when the database has one.
  if medcare_email is not null then
    perform pg_temp.registered('ER Two Pharma', upper(medcare_email));
  end if;
  -- A deactivated staff member's email still belongs to them.
  reset role;
  update public.profiles set deleted_at = now() where id = '9f000000-0000-4000-8000-000000000002';
  set local role service_role;
  perform pg_temp.registered('ER Two Pharma', 'er-staff@test.invalid');
  assert not exists (select 1 from public.access_requests where organization = 'ER Two Pharma'), 'nothing stored';
  -- The organization name is still checked first.
  perform pg_temp.expect_error('select pg_temp.submit(''ER Pharma'', ''er-super@test.invalid'')', 'P0001', 'organization_taken');
  -- An email without an account is stored; a Gmail-style variant is a different email.
  perform pg_temp.submit('ER Three Pharma', 'er-new@test.invalid');
  perform pg_temp.submit('ER Four Pharma', 'er-super+two@test.invalid');

  -- ---------- Accept: refused again, deactivated included ----------
  assert (select g.account_exists from public.get_access_request('9f000000-0000-4000-8000-0000000000a2', repeat('a', 64)) g),
    'the review page shows the email is registered';
  perform pg_temp.expect_error($q$select public.accept_access_request('9f000000-0000-4000-8000-0000000000a2', repeat('a', 64),
    '9f000000-0000-4000-8000-000000000003', null)$q$, 'P0001', 'email_in_use');
  assert (select status = 'pending' from public.access_requests where id = '9f000000-0000-4000-8000-0000000000a2'), 'still pending';
end;
$$;

reset role;

do $$
begin
  assert (select p.prosecdef and p.proconfig = array['search_path=""'] and p.proowner = 'postgres'::regrole
          from pg_proc p where p.oid = 'public.email_registered(text)'::regprocedure), 'definition';
  assert has_function_privilege('service_role', 'public.email_registered(text)', 'execute'), 'service_role';
  assert not has_function_privilege('authenticated', 'public.email_registered(text)', 'execute'), 'authenticated';
  assert not has_function_privilege('anon', 'public.email_registered(text)', 'execute'), 'anon';
end;
$$;

rollback;
