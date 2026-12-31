-- Tests for 20261208120000_delete_unsent_access_request.sql: a request whose team email failed is deleted with
-- its id and review token hash, only while pending and with no organization; then the same organization and
-- email can send it again. Only service_role may call it.
-- Only for a disposable LOCAL database with every migration applied; never the shared project. Everything is
-- rolled back. MedCare's rows are never read or changed.
begin;
set local plpgsql.check_asserts = on;

create function pg_temp.submit(p_organization text, p_email text, p_hash text) returns uuid language sql as $$
  select public.submit_access_request(p_organization, 'Request Person', null, p_email, '+966500000000', 10, null, p_hash,
    'info@organization.test', 'national', '1234', 'King Fahd Road', 'Al Olaya', 'Riyadh', '12345', null, null, 'A test organization.');
$$;
grant execute on function pg_temp.submit(text, text, text) to public;

set local role service_role;

do $$
declare
  v_id uuid;
  v_again uuid;
  v_other uuid;
begin
  v_id := pg_temp.submit('DU Pharma', 'du-person@test.invalid', repeat('a', 64));
  v_other := pg_temp.submit('DU Other Pharma', 'du-other@test.invalid', repeat('b', 64));

  -- A wrong token hash or an unknown id deletes nothing.
  assert not public.delete_unsent_access_request(v_id, repeat('c', 64)), 'wrong hash';
  assert not public.delete_unsent_access_request(gen_random_uuid(), repeat('a', 64)), 'unknown id';
  assert not public.delete_unsent_access_request(v_id, null), 'null hash';
  assert exists (select 1 from public.access_requests where id = v_id), 'kept';

  -- The right id and hash delete only that request.
  assert public.delete_unsent_access_request(v_id, repeat('a', 64)), 'deleted';
  assert not exists (select 1 from public.access_requests where id = v_id), 'gone';
  assert exists (select 1 from public.access_requests where id = v_other), 'other request kept';
  assert not public.delete_unsent_access_request(v_id, repeat('a', 64)), 'second delete';

  -- The same organization and email can send it again.
  v_again := pg_temp.submit('DU Pharma', 'du-person@test.invalid', repeat('d', 64));
  assert v_again is not null, 'sent again';

  -- A request that is no longer pending is never deleted.
  update public.access_requests set status = 'rejected', decided_at = now() where id = v_other;
  assert not public.delete_unsent_access_request(v_other, repeat('b', 64)), 'rejected request deleted';
  assert exists (select 1 from public.access_requests where id = v_other), 'rejected kept';
end;
$$;

reset role;

do $$
declare f record;
begin
  select p.prosecdef, p.proconfig, p.proowner into f from pg_proc p
  where p.oid = 'public.delete_unsent_access_request(uuid, text)'::regprocedure;
  assert f.prosecdef, 'security definer';
  assert f.proconfig = array['search_path=""'], 'search_path';
  assert f.proowner = 'postgres'::regrole, 'owner';
  assert has_function_privilege('service_role', 'public.delete_unsent_access_request(uuid, text)', 'execute'), 'service_role';
  assert not has_function_privilege('authenticated', 'public.delete_unsent_access_request(uuid, text)', 'execute'), 'authenticated';
  assert not has_function_privilege('anon', 'public.delete_unsent_access_request(uuid, text)', 'execute'), 'anon';
end;
$$;

rollback;
