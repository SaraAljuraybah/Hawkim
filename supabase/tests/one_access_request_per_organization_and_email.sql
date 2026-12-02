-- Tests for 20261202130000_one_access_request_per_organization_and_email.sql: one request per organization
-- name and one per email, whatever the earlier request's status; no 3-per-day limit. Only for a disposable
-- LOCAL database with every migration applied; never the shared project. Everything is rolled back.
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
-- A request through the function, as the access-requests Edge Function sends it.
create function pg_temp.submit(p_organization text, p_email text) returns uuid language sql as $$
  select public.submit_access_request(p_organization, 'Request Person', null, p_email, '+966500000000', 10, null, repeat('a', 64),
    'info@organization.test', 'King Fahd Road, Riyadh', null, null, 'A test organization.');
$$;
create function pg_temp.refused(p_organization text, p_email text, p_error text) returns void language plpgsql as $$
begin
  perform pg_temp.expect_error(format('select pg_temp.submit(%L, %L)', p_organization, p_email), 'P0001', p_error);
end;
$$;

-- Older rows, stored directly with old dates (the indexes leave them out): a name twice and an email twice,
-- as the live table may have them, and a rejected request.
insert into public.access_requests (organization, contact_name, email, phone, approx_users, status, review_token_hash, review_expires_at, created_at)
values
  ('OR Old Dup', 'Old Person', 'or-old-1@test.invalid', '+966500000000', 5, 'rejected', repeat('b', 64), now() + interval '14 days', '2026-11-01 10:00+00'),
  ('or  old dup', 'Old Person', 'or-old-2@test.invalid', '+966500000000', 5, 'pending', repeat('b', 64), now() + interval '14 days', '2026-11-02 10:00+00'),
  ('OR Old Mail A', 'Old Person', 'or-shared@test.invalid', '+966500000000', 5, 'rejected', repeat('b', 64), now() + interval '14 days', '2026-11-03 10:00+00'),
  ('OR Old Mail B', 'Old Person', 'or-shared@test.invalid', '+966500000000', 5, 'pending', repeat('b', 64), now() + interval '14 days', '2026-11-04 10:00+00'),
  ('OR Old Rejected', 'Old Person', 'or-rejected@test.invalid', '+966500000000', 5, 'rejected', repeat('b', 64), now() + interval '14 days', '2026-11-05 10:00+00');

do $$
declare
  first uuid;
  v_count integer;
begin
  -- Existing duplicates stay as they were.
  assert (select count(*) from public.access_requests where email = 'or-shared@test.invalid') = 2, 'old email duplicates kept';
  assert (select count(*) from public.access_requests where organization in ('OR Old Dup', 'or  old dup')) = 2, 'old name duplicates kept';

  -- A new organization and email: stored.
  first := pg_temp.submit('  Jeddah   Pharma ', 'one@test.invalid');
  assert (select status = 'pending' from public.access_requests where id = first), 'stored';

  -- ---------- Duplicate organization name: refused with organization_taken, nothing stored ----------
  perform pg_temp.refused('Jeddah Pharma', 'two@test.invalid', 'organization_taken');
  perform pg_temp.refused('  JEDDAH    pharma ', 'three@test.invalid', 'organization_taken');
  perform pg_temp.refused(E'jeddah\tpharma', 'four@test.invalid', 'organization_taken');
  -- Whatever the earlier request's status: rejected ones count, old ones too.
  perform pg_temp.refused('or old rejected', 'five@test.invalid', 'organization_taken');
  perform pg_temp.refused('OR OLD DUP', 'six@test.invalid', 'organization_taken');
  perform public.reject_access_request(first, repeat('a', 64));
  perform pg_temp.refused('Jeddah Pharma', 'seven@test.invalid', 'organization_taken');
  assert not exists (select 1 from public.access_requests where email in
    ('two@test.invalid', 'three@test.invalid', 'four@test.invalid', 'five@test.invalid', 'six@test.invalid', 'seven@test.invalid')), 'nothing stored';

  -- ---------- Duplicate email: refused with email_taken, ignoring case and spaces ----------
  perform pg_temp.refused('Dammam Pharma', 'one@test.invalid', 'email_taken');
  perform pg_temp.refused('Dammam Pharma', '  ONE@Test.Invalid ', 'email_taken');
  -- Whatever the earlier request's status (the first request is rejected now), old ones too.
  perform pg_temp.refused('Dammam Pharma', 'or-rejected@test.invalid', 'email_taken');
  perform pg_temp.refused('Dammam Pharma', 'or-shared@test.invalid', 'email_taken');
  assert not exists (select 1 from public.access_requests where organization = 'Dammam Pharma'), 'nothing stored';
  -- The name is checked first: both taken gives organization_taken.
  perform pg_temp.refused('Jeddah Pharma', 'one@test.invalid', 'organization_taken');

  -- ---------- The 3-per-day limit is gone ----------
  -- Different emails and names, many in a row: all stored (no too_many_requests).
  for v_count in 1..5 loop
    perform pg_temp.submit('OR Many ' || v_count, 'many-' || v_count || '@test.invalid');
  end loop;
  assert (select count(*) from public.access_requests where organization like 'OR Many %') = 5, 'no daily limit';
  -- The same email a second time is refused as taken, never as too many.
  perform pg_temp.refused('OR Many 6', 'many-1@test.invalid', 'email_taken');

  -- ---------- The indexes, on their own (two submissions at the same moment) ----------
  perform pg_temp.expect_error($q$insert into public.access_requests (organization, contact_name, email, phone, approx_users, review_token_hash, review_expires_at)
    values ('OR MANY 1', 'X', 'race-1@test.invalid', '+966500000000', 5, repeat('c', 64), now() + interval '14 days')$q$, '23505');
  perform pg_temp.expect_error($q$insert into public.access_requests (organization, contact_name, email, phone, approx_users, review_token_hash, review_expires_at)
    values ('OR Race Two', 'X', 'MANY-2@test.invalid', '+966500000000', 5, repeat('c', 64), now() + interval '14 days')$q$, '23505');
  assert (select i.indisunique and pg_get_expr(i.indpred, i.indrelid) like '%created_at >=%'
          from pg_index i where i.indexrelid = 'public.access_requests_organization_once'::regclass), 'organization index: unique, new rows only';
  assert (select i.indisunique and pg_get_expr(i.indpred, i.indrelid) like '%created_at >=%'
          from pg_index i where i.indexrelid = 'public.access_requests_email_once'::regclass), 'email index: unique, new rows only';

  -- ---------- The function's definition and grants are unchanged ----------
  assert (select p.prosecdef and p.proconfig = array['search_path=""'] and p.proowner = 'postgres'::regrole
          from pg_proc p where p.oid = 'public.submit_access_request(text, text, text, text, text, integer, text, text, text, text, text, text, text)'::regprocedure), 'definition';
  assert has_function_privilege('service_role', 'public.submit_access_request(text, text, text, text, text, integer, text, text, text, text, text, text, text)', 'execute'), 'service_role';
  assert not has_function_privilege('authenticated', 'public.submit_access_request(text, text, text, text, text, integer, text, text, text, text, text, text, text)', 'execute'), 'authenticated';
  assert not has_function_privilege('anon', 'public.submit_access_request(text, text, text, text, text, integer, text, text, text, text, text, text, text)', 'execute'), 'anon';
end;
$$;

rollback;
