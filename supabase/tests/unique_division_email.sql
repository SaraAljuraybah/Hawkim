-- Tests for 20261206160000_unique_division_email.sql: an email is used by one active division per organization,
-- ignoring case and surrounding spaces, on add and on edit (save_division), and by the unique index.
-- Only for a disposable LOCAL database with every migration applied; never the shared project. Everything is
-- rolled back. Uses two organizations of its own (from Request Hawkim); MedCare is not touched.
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
create function pg_temp.act_as(p_user uuid, p_role text default 'authenticated') returns void
language plpgsql as $$
begin
  perform set_config('role', p_role, true);
  perform set_config('request.jwt.claim.sub', coalesce(p_user::text, ''), true);
end;
$$;
grant execute on function pg_temp.expect_error(text, text, text), pg_temp.act_as(uuid, text) to public;

-- Two organizations, each with its Super Admin.
insert into public.access_requests (id, organization, contact_name, email, phone, approx_users, review_token_hash, review_expires_at, created_at)
values
  ('9b200000-0000-4000-8000-0000000000a1', 'UE One Pharma', 'UE One', 'ue-one@test.invalid', '+966500000051', 10, repeat('a', 64), now() + interval '1 day', '2026-11-01 10:00+00'),
  ('9b200000-0000-4000-8000-0000000000a2', 'UE Two Pharma', 'UE Two', 'ue-two@test.invalid', '+966500000052', 10, repeat('a', 64), now() + interval '1 day', '2026-11-02 10:00+00');
insert into auth.users (id, email, aud, role) values
  ('9b200000-0000-4000-8000-000000000001', 'ue-one@test.invalid', 'authenticated', 'authenticated'),
  ('9b200000-0000-4000-8000-000000000002', 'ue-two@test.invalid', 'authenticated', 'authenticated');
select pg_temp.act_as(null, 'service_role');
select public.accept_access_request('9b200000-0000-4000-8000-0000000000a1', repeat('a', 64), '9b200000-0000-4000-8000-000000000001', null);
select public.accept_access_request('9b200000-0000-4000-8000-0000000000a2', repeat('a', 64), '9b200000-0000-4000-8000-000000000002', null);
reset role;

do $$
declare
  first_division text;
  second_division text;
  stamp timestamptz;
  org_one uuid := (select organization_id from public.profiles where id = '9b200000-0000-4000-8000-000000000001');
begin
  perform pg_temp.act_as('9b200000-0000-4000-8000-000000000001');
  first_division := public.save_division(null, 'UE Safety', 'Safety work', 'safety@ue.test', null);

  -- ---------- Add: a used email is refused, ignoring case and spaces; nothing stored ----------
  perform pg_temp.expect_error($q$select public.save_division(null, 'UE Quality', 'Quality work', 'safety@ue.test', null)$q$, '23505', 'Division email already exists');
  perform pg_temp.expect_error($q$select public.save_division(null, 'UE Quality', 'Quality work', '  SAFETY@UE.Test ', null)$q$, '23505', 'Division email already exists');
  assert not exists (select 1 from public.divisions where name = 'UE Quality'), 'nothing stored';
  -- A Gmail-style variant is a different email.
  second_division := public.save_division(null, 'UE Quality', 'Quality work', 'safety+quality@ue.test', null);

  -- ---------- Edit: another division's email is refused; its own email (any case) is kept ----------
  stamp := (select updated_at from public.divisions where id = second_division);
  perform pg_temp.expect_error(format('select public.save_division(%L, %L, %L, %L, %L)', second_division, 'UE Quality', 'Quality work', 'Safety@ue.test', stamp),
    '23505', 'Division email already exists');
  assert (select email = 'safety+quality@ue.test' from public.divisions where id = second_division), 'unchanged';
  stamp := (select updated_at from public.divisions where id = first_division);
  perform public.save_division(first_division, 'UE Safety', 'Safety work, updated', 'SAFETY@ue.test', stamp);

  -- ---------- Another organization may use the same email ----------
  perform pg_temp.act_as('9b200000-0000-4000-8000-000000000002');
  perform public.save_division(null, 'UE Safety', 'Safety work', 'safety@ue.test', null);

  -- ---------- A deleted division's email is free again (as names are) ----------
  perform pg_temp.act_as(null, 'postgres');
  update public.divisions set is_active = false where id = first_division;
  perform pg_temp.act_as('9b200000-0000-4000-8000-000000000001');
  perform public.save_division(null, 'UE Pharmacy', 'Pharmacy work', 'safety@ue.test', null);

  -- ---------- The index on its own (two saves at the same moment) ----------
  perform pg_temp.act_as(null, 'postgres');
  perform pg_temp.expect_error(format($q$insert into public.divisions (id, name, description, email, organization_id)
    values ('ue-race', 'UE Race', 'Race', ' Safety@UE.test', %L)$q$, org_one), '23505');
  -- Divisions without an email (the default ones) are left out.
  assert (select count(*) from public.divisions where organization_id = org_one and email is null) >= 2, 'several without an email';
  assert (select i.indisunique from pg_index i where i.indexrelid = 'public.divisions_organization_email_unique'::regclass), 'unique index';
end;
$$;

rollback;
