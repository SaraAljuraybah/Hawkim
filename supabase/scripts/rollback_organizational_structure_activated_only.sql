-- Undoes supabase/migrations/20270101120000_organizational_structure_activated_only.sql:
-- get_organizational_structure goes back to its 20261214120000 body (people whose invitation is sent or expired,
-- not yet activated, are listed in their department again; cancelled ones stay out).
-- Stops before changing anything if the live body is neither the 20270101120000 one nor already the 20261214120000 one.
-- Running it again changes nothing.
begin;

do $guard$
declare
  item record;
  live text;
begin
  for item in
    select * from (values
      ('public.get_organizational_structure()', array['0af85fc61df839384e4be022bfd622da', '6203e209c0f15762da631cd23cb6c59f'])
    ) v(fn, expected)
  loop
    select md5(btrim(regexp_replace(p.prosrc, '[[:space:]]+', ' ', 'g'))) into live
    from pg_catalog.pg_proc p where p.oid = to_regprocedure(item.fn);
    if live is null or not (live = any (item.expected)) then
      raise exception 'rollback of 20270101120000: the live % differs from the body this was written from (md5 %); nothing was changed. Compare it by hand.',
        item.fn, coalesce(live, 'none: the function is missing');
    end if;
  end loop;
end;
$guard$;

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
