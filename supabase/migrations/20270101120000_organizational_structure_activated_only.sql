-- Organizational Structure lists only people who have activated their account.
--
-- Before (20261214120000): get_organizational_structure left out people whose invitation was cancelled and
-- deactivated people (deleted_at), but listed people whose invitation was sent and not yet activated, expired or not.
--
-- Now:
--   0. The live bodies of get_organizational_structure (20261214120000's) and get_unactivated_people
--      (20261123120000's, which the new rule relies on) are compared, whitespace aside, with the ones this file was
--      written from (or, for get_organizational_structure, with this file's own body: running it again changes
--      nothing). If either differs or is missing, the migration stops before changing anything.
--   1. Everyone get_unactivated_people returns is left out: an invitation that is sent, expired or cancelled and
--      not activated since. People with no invitation record (older or seeded accounts) stay listed; a person who
--      activates later is listed from then on; deactivated people stay out, as before. Everything else is
--      unchanged: still security invoker, same JSON, same grants. The Dashboard's Employees count and the admin
--      Department Details member list follow the same rule (frontend).
--
-- No table change. No Edge Function to redeploy.
-- Undo: supabase/scripts/rollback_organizational_structure_activated_only.sql

begin;

-- ---------- 0. The live functions are the ones this migration was written from ----------
do $guard$
declare
  item record;
  live text;
begin
  for item in
    select * from (values
      ('public.get_organizational_structure()', array['6203e209c0f15762da631cd23cb6c59f', '0af85fc61df839384e4be022bfd622da']),
      ('public.get_unactivated_people()', array['1d351539f0ec3ecf24639f5263944694'])
    ) v(fn, expected)
  loop
    select md5(btrim(regexp_replace(p.prosrc, '[[:space:]]+', ' ', 'g'))) into live
    from pg_catalog.pg_proc p where p.oid = to_regprocedure(item.fn);
    if live is null or not (live = any (item.expected)) then
      raise exception '20270101120000: the live % differs from the body this was written from (md5 %); nothing was changed. Compare it by hand.',
        item.fn, coalesce(live, 'none: the function is missing');
    end if;
  end loop;
end;
$guard$;

-- ---------- 1. Only people who have activated their account ----------
create or replace function public.get_organizational_structure() returns jsonb
language plpgsql stable security invoker set search_path = ''
as $$
begin
  if not public.can_read_organizational_structure() then
    raise exception 'Only an active user can view organizational structure' using errcode = '42501';
  end if;
  return (
    with roles as (
      select user_id, jsonb_agg(role order by role) as permissions
      from public.user_roles group by user_id
    ), unactivated as (
      -- 20270101120000: everyone whose invitation isn't activated: sent, expired or cancelled (get_unactivated_people,
      -- as the people list). People with no invitation record (older accounts) are activated.
      select u.user_id from public.get_unactivated_people() u
    ), members as (
      select p.department_id, jsonb_agg(jsonb_build_object(
        'id', p.id, 'name', p.full_name, 'initials', p.initials, 'email', p.email,
        'phone', p.phone, 'position', p.position, 'permissions', coalesce(r.permissions, '[]'::jsonb)
      ) order by p.full_name, p.id) as employees
      from public.profiles p left join roles r on r.user_id = p.id
      where p.deleted_at is null and not exists (select 1 from unactivated x where x.user_id = p.id)
      group by p.department_id
    ), emails as (
      select e.kind, e.id, e.email from public.organizational_structure_emails() e
    )
    select jsonb_build_object(
      'organization', null,
      'divisions', (select coalesce(jsonb_agg(jsonb_build_object('id', v.id, 'name', v.name, 'email', e.email) order by v.name, v.id), '[]'::jsonb)
        from public.divisions v left join emails e on e.kind = 'division' and e.id = v.id
        where v.is_active is not false),
      'departments', (select coalesce(jsonb_agg(jsonb_build_object(
        'id', d.id, 'name', d.name, 'divisionId', d.division_id, 'email', e.email,
        'employees', coalesce(m.employees, '[]'::jsonb)
      ) order by d.name, d.id), '[]'::jsonb)
      from public.departments d left join members m on m.department_id = d.id
        left join emails e on e.kind = 'department' and e.id = d.id
      where d.removed_at is null)
    )
  );
end;
$$;
revoke all on function public.get_organizational_structure() from public, anon, authenticated;
grant execute on function public.get_organizational_structure() to authenticated;

notify pgrst, 'reload schema';

commit;
