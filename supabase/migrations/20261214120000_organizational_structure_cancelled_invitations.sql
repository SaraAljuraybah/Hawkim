-- Organizational Structure leaves out people whose invitation was cancelled (PBI 34, SCRUM-47).
--
-- Before: get_organizational_structure listed every person whose account wasn't deactivated (deleted_at),
-- so someone whose invitation an Admin cancelled still showed in their department.
--
-- Now:
--   0. The live body of get_organizational_structure is compared (whitespace aside) with the one this file
--      was written from (20261119140000's). If it differs, the migration stops before changing anything.
--   1. People whose invitation was cancelled (get_unactivated_people's cancelled flag: cancelled and not
--      activated since) are left out. People still waiting on a pending invitation stay, as before. A person
--      invited again is listed again. The Dashboard's Employees count follows the same rule (frontend).
--      Everything else is unchanged: still security invoker, same columns, same grants.
--
-- No table change. No Edge Function to redeploy.
-- Undo: supabase/scripts/rollback_organizational_structure_cancelled_invitations.sql

begin;

-- ---------- 0. The live function is the one this migration was written from ----------
do $$
declare
  live text;
begin
  select md5(btrim(regexp_replace(p.prosrc, '[[:space:]]+', ' ', 'g'))) into live
  from pg_catalog.pg_proc p where p.oid = 'public.get_organizational_structure()'::regprocedure;
  if live is distinct from 'b44aa6e2c67d8b9c961ce57f292e0662' then
    raise exception '20261214120000: the live public.get_organizational_structure() differs from the body this migration was written from (md5 %); nothing was changed. Compare them by hand.', live;
  end if;
end;
$$;

-- ---------- 1. Without people whose invitation was cancelled ----------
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
    ), cancelled as (
      -- 20261214120000: people whose invitation an Admin cancelled (get_unactivated_people, as the people list).
      select u.user_id from public.get_unactivated_people() u where u.cancelled
    ), members as (
      select p.department_id, jsonb_agg(jsonb_build_object(
        'id', p.id, 'name', p.full_name, 'initials', p.initials, 'email', p.email,
        'phone', p.phone, 'position', p.position, 'permissions', coalesce(r.permissions, '[]'::jsonb)
      ) order by p.full_name, p.id) as employees
      from public.profiles p left join roles r on r.user_id = p.id
      where p.deleted_at is null and p.id not in (select c.user_id from cancelled c)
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
