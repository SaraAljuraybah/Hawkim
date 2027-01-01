-- Only for a disposable LOCAL database with all migrations, never the shared Supabase project.
-- Calls get_organizational_structure as the API would (role authenticated, the caller's id in the JWT
-- claims). Everything is rolled back at the end.
-- 20270101120000_organizational_structure_activated_only.sql: only people who have activated their account are
-- listed in their department. People with no invitation record (older accounts) count as activated. An invitation
-- that is sent, expired or cancelled (and not activated since) keeps the person out, and so does deactivation.
-- Someone who activates later is listed from then on. A staff viewer and an Admin viewer see the same list.
-- Run without that migration, the sent and expired people are listed and this test fails.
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

-- As the person (role authenticated, their id in the JWT claims), or back as the owner.
create function pg_temp.as_user(p_id uuid) returns void language plpgsql as $$
begin
  perform set_config('request.jwt.claim.sub', p_id::text, true);
  perform set_config('role', 'authenticated', true);
end;
$$;
grant execute on function pg_temp.as_user(uuid) to public;

insert into public.departments (id, name, initials, division_id) values ('oao-home', 'Structure Activated Only', 'SA', 'rnd');
insert into auth.users (id, email, aud, role)
select ('c9b00000-0000-4000-8000-' || lpad(n::text, 12, '0'))::uuid, 'oao-' || n || '@test.invalid', 'authenticated', 'authenticated'
from generate_series(1, 8) n;
insert into public.profiles (id, full_name, email, initials, department_id)
select ('c9b00000-0000-4000-8000-' || lpad(n::text, 12, '0'))::uuid, 'OAO Person ' || n, 'oao-' || n || '@test.invalid', 'OP',
       case when n = 8 then null else 'oao-home' end
from generate_series(1, 8) n;
insert into public.user_roles (user_id, role)
select ('c9b00000-0000-4000-8000-' || lpad(n::text, 12, '0'))::uuid, 'author'::public.app_role from generate_series(1, 7) n;
insert into public.user_roles (user_id, role) values ('c9b00000-0000-4000-8000-000000000008', 'admin');

-- 1 the staff viewer (no invitation record), 2 activated, 3 sent, 4 expired, 5 cancelled, 6 deactivated,
-- 7 cancelled then invited again, 8 an Admin viewer (no department, no invitation record).
insert into public.user_invitations (user_id, sent_at) values
  ('c9b00000-0000-4000-8000-000000000002', now() - interval '2 days'),
  ('c9b00000-0000-4000-8000-000000000003', now()),
  ('c9b00000-0000-4000-8000-000000000004', now() - public.invitation_lifetime() - interval '1 hour'),
  ('c9b00000-0000-4000-8000-000000000005', now()),
  ('c9b00000-0000-4000-8000-000000000006', now()),
  ('c9b00000-0000-4000-8000-000000000007', now());
update public.user_invitations set activated_at = now() - interval '1 day' where user_id = 'c9b00000-0000-4000-8000-000000000002';
update public.user_invitations set cancelled_at = now() where user_id in ('c9b00000-0000-4000-8000-000000000005', 'c9b00000-0000-4000-8000-000000000007');
update public.profiles set deleted_at = now() where id = 'c9b00000-0000-4000-8000-000000000006';

do $$
declare
  ids text[];
  only_activated constant text[] := array['c9b00000-0000-4000-8000-000000000001', 'c9b00000-0000-4000-8000-000000000002'];
begin
  -- The function keeps its shape: security invoker, not for anonymous callers.
  assert (select not prosecdef from pg_proc where oid = 'public.get_organizational_structure()'::regprocedure), 'Still security invoker';
  assert not has_function_privilege('anon', 'public.get_organizational_structure()', 'execute'), 'Anonymous execution must be denied';
  assert has_function_privilege('authenticated', 'public.get_organizational_structure()', 'execute'), 'Signed-in users can call it';

  -- The expired person's invitation really is past its lifetime (and still not activated).
  assert (select now() >= i.sent_at + public.invitation_lifetime() and i.activated_at is null
          from public.user_invitations i where i.user_id = 'c9b00000-0000-4000-8000-000000000004'), 'Person 4 is expired';

  -- Staff viewer: only the person with no invitation record (1) and the activated person (2).
  perform pg_temp.as_user('c9b00000-0000-4000-8000-000000000001');
  ids := pg_temp.listed('oao-home');
  assert ids = only_activated, 'Staff viewer: only activated people (1, 2): ' || ids::text;

  -- Admin viewer: the same list.
  reset role;
  perform pg_temp.as_user('c9b00000-0000-4000-8000-000000000008');
  ids := pg_temp.listed('oao-home');
  assert ids = only_activated, 'Admin viewer: only activated people (1, 2): ' || ids::text;

  -- The sent (3) and expired (4) people activate: listed from then on.
  reset role;
  update public.user_invitations set activated_at = now()
  where user_id in ('c9b00000-0000-4000-8000-000000000003', 'c9b00000-0000-4000-8000-000000000004');
  perform pg_temp.as_user('c9b00000-0000-4000-8000-000000000001');
  ids := pg_temp.listed('oao-home');
  assert ids = array['c9b00000-0000-4000-8000-000000000001', 'c9b00000-0000-4000-8000-000000000002',
                     'c9b00000-0000-4000-8000-000000000003', 'c9b00000-0000-4000-8000-000000000004'],
    'After activating, 3 and 4 are listed: ' || ids::text;

  -- Cancelled, then invited again (as add_user's re-invite): still out until they activate.
  reset role;
  update public.user_invitations set cancelled_at = null, cancelled_by = null, sent_at = now()
  where user_id = 'c9b00000-0000-4000-8000-000000000007';
  perform pg_temp.as_user('c9b00000-0000-4000-8000-000000000001');
  assert not ('c9b00000-0000-4000-8000-000000000007' = any (pg_temp.listed('oao-home'))), 'Invited again, not activated: left out';
  reset role;
  update public.user_invitations set activated_at = now() where user_id = 'c9b00000-0000-4000-8000-000000000007';
  perform pg_temp.as_user('c9b00000-0000-4000-8000-000000000001');
  assert 'c9b00000-0000-4000-8000-000000000007' = any (pg_temp.listed('oao-home')), 'Invited again, then activated: listed';

  -- Still out: the cancelled (5) and the deactivated (6) person, even once the deactivated one's invitation is activated.
  reset role;
  update public.user_invitations set activated_at = now() where user_id = 'c9b00000-0000-4000-8000-000000000006';
  perform pg_temp.as_user('c9b00000-0000-4000-8000-000000000001');
  ids := pg_temp.listed('oao-home');
  assert not ('c9b00000-0000-4000-8000-000000000005' = any (ids)), 'Cancelled: left out';
  assert not ('c9b00000-0000-4000-8000-000000000006' = any (ids)), 'Deactivated: left out';
  reset role;
end;
$$;

rollback;
