-- Tests for 20261207120000_organization_email_different.sql: Request Hawkim refuses an organization email that is
-- the contact person's email (organization_email_same), ignoring case and surrounding spaces, before anything is
-- stored; a different organization email is still accepted, and the other refusals are unchanged.
-- Only for a disposable LOCAL database with every migration applied; never the shared project. Everything is
-- rolled back. MedCare's rows are never read or changed.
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
create function pg_temp.submit(p_organization text, p_email text, p_organization_email text) returns uuid language sql as $$
  select public.submit_access_request(p_organization, 'Request Person', null, p_email, '+966500000000', 10, null, repeat('a', 64),
    p_organization_email, 'national', '1234', 'King Fahd Road', 'Al Olaya', 'Riyadh', '12345', null, null, 'A test organization.');
$$;
grant execute on function pg_temp.expect_error(text, text, text), pg_temp.submit(text, text, text) to public;

set local role service_role;

do $$
declare
  before_count bigint := (select count(*) from public.access_requests);
  new_id uuid;
begin
  -- ---------- The same address: refused, nothing stored ----------
  perform pg_temp.expect_error($q$select pg_temp.submit('OED Pharma', 'oed-person@test.invalid', 'oed-person@test.invalid')$q$,
    'P0001', 'organization_email_same');
  -- Ignoring case and surrounding spaces, on either side.
  perform pg_temp.expect_error($q$select pg_temp.submit('OED Pharma', '  OED-Person@Test.Invalid ', 'oed-person@test.invalid')$q$,
    'P0001', 'organization_email_same');
  perform pg_temp.expect_error($q$select pg_temp.submit('OED Pharma', 'oed-person@test.invalid', '  OED-PERSON@test.INVALID  ')$q$,
    'P0001', 'organization_email_same');
  assert (select count(*) from public.access_requests) = before_count, 'a refused request was stored';

  -- The refusal carries the organization-email hint.
  begin
    perform pg_temp.submit('OED Pharma', 'oed-person@test.invalid', 'OED-person@test.invalid');
    assert false, 'not refused';
  exception when sqlstate 'P0001' then
    declare v_hint text;
    begin
      get stacked diagnostics v_hint = pg_exception_hint;
      assert sqlerrm = 'organization_email_same' and v_hint = 'organization-email', 'message ' || sqlerrm || ' hint ' || coalesce(v_hint, '');
    end;
  end;

  -- An invalid organization email keeps its own refusal (checked first).
  perform pg_temp.expect_error($q$select pg_temp.submit('OED Pharma', 'oed-person@test.invalid', 'oed-person')$q$,
    'P0001', 'invalid_organization_details');

  -- ---------- A different address: accepted as before ----------
  new_id := pg_temp.submit('OED Pharma', 'oed-person@test.invalid', 'info@oed-pharma.test');
  assert (select organization_email from public.access_requests where id = new_id) = 'info@oed-pharma.test', 'organization email stored';
  assert (select email from public.access_requests where id = new_id) = 'oed-person@test.invalid', 'contact email stored';
  -- Only the contact emails differ by a "+tag": different addresses, so accepted.
  perform pg_temp.submit('OED Two Pharma', 'oed-two@test.invalid', 'oed-two+org@test.invalid');

  -- ---------- The other refusals are unchanged ----------
  perform pg_temp.expect_error($q$select pg_temp.submit('OED Pharma', 'oed-other@test.invalid', 'info2@oed-pharma.test')$q$,
    'P0001', 'organization_taken');
  perform pg_temp.expect_error($q$select pg_temp.submit('OED Three Pharma', 'oed-person@test.invalid', 'info3@oed-pharma.test')$q$,
    'P0001', 'email_taken');
end;
$$;

reset role;

-- Same signature, SECURITY DEFINER, empty search_path, and still not callable by anon or authenticated.
do $$
declare f record;
begin
  select p.prosecdef, p.proconfig into f from pg_proc p
  where p.oid = 'public.submit_access_request(text, text, text, text, text, integer, text, text, text, text, text, text, text, text, text, text, text, text)'::regprocedure;
  assert f.prosecdef, 'security definer';
  assert f.proconfig = array['search_path=""'], 'search_path ' || coalesce(f.proconfig::text, 'null');
  assert not has_function_privilege('anon', 'public.submit_access_request(text, text, text, text, text, integer, text, text, text, text, text, text, text, text, text, text, text, text)', 'execute'), 'anon';
  assert not has_function_privilege('authenticated', 'public.submit_access_request(text, text, text, text, text, integer, text, text, text, text, text, text, text, text, text, text, text, text)', 'execute'), 'authenticated';
end;
$$;

rollback;
