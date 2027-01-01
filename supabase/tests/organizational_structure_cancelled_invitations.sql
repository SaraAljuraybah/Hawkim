-- Only for a disposable LOCAL database with all migrations, never the shared Supabase project.
-- Calls get_organizational_structure as the API would (role authenticated, the caller's id in the JWT
-- claims). Everything is rolled back at the end.
-- 20261214120000_organizational_structure_cancelled_invitations.sql (PBI 34): a person whose invitation was
-- cancelled is left out of their department; a deactivated person stays out, as before.
-- Since 20270101120000_organizational_structure_activated_only.sql a pending invitation keeps the person out too,
-- and a person invited again after a cancel is listed once they activate (organizational_structure_activated_only.sql
-- covers every status).
-- Run without 20261214120000, the cancelled person is listed and this test fails.
begin;
set local plpgsql.check_asserts = on;

-- The ids listed in the department, as the caller sees them.
create function pg_temp.listed(p_department text) returns text[]
language sql as $$
  select coalesce(array_agg(e->>'id' order by e->>'id'), '{}')
  from jsonb_array_elements(public.get_organizational_structure()->'departments') d,
       jsonb_array_elements(d->'employees') e
  where d->>'id' = p_department
$$;
grant execute on function pg_temp.listed(text) to public;

insert into public.departments (id, name, initials, division_id) values ('osc-home', 'Structure Invitations', 'SI', 'rnd');
insert into auth.users (id, email, aud, role)
select ('c9a00000-0000-4000-8000-' || lpad(n::text, 12, '0'))::uuid, 'osc-' || n || '@test.invalid', 'authenticated', 'authenticated'
from generate_series(1, 6) n;
insert into public.profiles (id, full_name, email, initials, department_id)
select ('c9a00000-0000-4000-8000-' || lpad(n::text, 12, '0'))::uuid, 'OSC Person ' || n, 'osc-' || n || '@test.invalid', 'OP', 'osc-home'
from generate_series(1, 6) n;
insert into public.user_roles (user_id, role)
select ('c9a00000-0000-4000-8000-' || lpad(n::text, 12, '0'))::uuid, 'author'::public.app_role from generate_series(1, 6) n;

-- 1 the viewer (no invitation record), 2 pending, 3 cancelled, 4 activated, 5 cancelled then invited again,
-- 6 deactivated.
insert into public.user_invitations (user_id, sent_at) values
  ('c9a00000-0000-4000-8000-000000000002', now()),
  ('c9a00000-0000-4000-8000-000000000003', now()),
  ('c9a00000-0000-4000-8000-000000000004', now() - interval '2 days'),
  ('c9a00000-0000-4000-8000-000000000005', now());
update public.user_invitations set cancelled_at = now() where user_id = 'c9a00000-0000-4000-8000-000000000003';
update public.user_invitations set activated_at = now() where user_id = 'c9a00000-0000-4000-8000-000000000004';
update public.profiles set deleted_at = now() where id = 'c9a00000-0000-4000-8000-000000000006';

do $$
declare
  ids text[];
begin
  set local role authenticated;
  perform set_config('request.jwt.claim.sub', 'c9a00000-0000-4000-8000-000000000001', true);
  ids := pg_temp.listed('osc-home');
  assert ids = array[
    'c9a00000-0000-4000-8000-000000000001', 'c9a00000-0000-4000-8000-000000000004'
  ], 'Without the cancelled (3) and the deactivated (6) person, nor the not yet activated (2, 5): ' || ids::text;

  -- Cancelled, then invited again (as resend after an undo): listed again once they activate.
  reset role;
  update public.user_invitations set cancelled_at = now() where user_id = 'c9a00000-0000-4000-8000-000000000005';
  set local role authenticated;
  assert not ('c9a00000-0000-4000-8000-000000000005' = any (pg_temp.listed('osc-home'))), 'Cancelled: left out';
  reset role;
  update public.user_invitations set cancelled_at = null, sent_at = now() where user_id = 'c9a00000-0000-4000-8000-000000000005';
  set local role authenticated;
  assert not ('c9a00000-0000-4000-8000-000000000005' = any (pg_temp.listed('osc-home'))), 'Invited again, not activated: left out';
  reset role;
  update public.user_invitations set activated_at = now() where user_id = 'c9a00000-0000-4000-8000-000000000005';
  set local role authenticated;
  assert 'c9a00000-0000-4000-8000-000000000005' = any (pg_temp.listed('osc-home')), 'Invited again, then activated: listed';
end;
$$;

rollback;
