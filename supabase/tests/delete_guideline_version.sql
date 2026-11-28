-- Tests for 20261129120000_delete_guideline_version.sql: an Admin deletes a published GVP version that
-- isn't current and that no compliance check used, with its requirements and sample findings; the
-- current one ('current') and a used one ('used') are refused; another organization's is not found;
-- only an Admin may; used_by_checks says which; a deleted version's index folder becomes removable.
-- Only for a disposable LOCAL database with every migration and the seed applied. Everything is rolled back.
begin;
set local plpgsql.check_asserts = on;

create function pg_temp.expect_error(p_sql text, p_state text, p_hint text default null) returns void
language plpgsql as $$
declare rejected boolean := false; v_hint text;
begin
  begin execute p_sql;
  exception when others then
    get stacked diagnostics v_hint = pg_exception_hint;
    if sqlstate <> p_state then raise; end if;
    if p_hint is not null and v_hint is distinct from p_hint then
      raise exception 'Expected hint % but got % from %', p_hint, v_hint, p_sql;
    end if;
    rejected := true;
  end;
  assert rejected, 'Expected ' || p_state || coalesce(' (' || p_hint || ')', '') || ' from ' || p_sql;
end;
$$;
create function pg_temp.act_as(p_user uuid, p_role text default 'authenticated') returns void
language plpgsql as $$
begin
  perform set_config('role', p_role, true);
  perform set_config('request.jwt.claim.sub', coalesce(p_user::text, ''), true);
end;
$$;
create function pg_temp.as_owner() returns void
language plpgsql as $$
begin
  perform set_config('role', 'postgres', true);
  perform set_config('request.jwt.claim.sub', '', true);
end;
$$;
grant execute on function pg_temp.expect_error(text, text, text), pg_temp.act_as(uuid, text), pg_temp.as_owner() to public;

-- Del Org: an Admin, a staff member without the Admin role, an old version 3.1 (no check used it, two
-- requirements, a sample finding) and the current version 3.2.
-- MedCare: its own Admin, to show Del Org's versions are not found for another organization.
insert into auth.users (id, email, aud, role)
select ('98700000-0000-4000-8000-' || lpad(n::text, 12, '0'))::uuid, 'gvd-' || n || '@test.invalid', 'authenticated', 'authenticated'
from generate_series(1, 3) n;
insert into public.organizations (id, name) values ('98700000-0000-4000-8000-0000000000aa', 'Del Org');
insert into public.profiles (id, full_name, email, initials, department_id, phone, "position", organization_id)
values ('98700000-0000-4000-8000-000000000001', 'Del Admin', 'gvd-1@test.invalid', 'DA', null, '+966512345701', null, '98700000-0000-4000-8000-0000000000aa'),
       ('98700000-0000-4000-8000-000000000002', 'Del Staff', 'gvd-2@test.invalid', 'DS', null, '+966512345702', null, '98700000-0000-4000-8000-0000000000aa');
insert into public.profiles (id, full_name, email, initials, department_id, phone, "position")
values ('98700000-0000-4000-8000-000000000003', 'Del Med Admin', 'gvd-3@test.invalid', 'MA', null, '+966512345703', null);
insert into public.user_roles (user_id, role)
values ('98700000-0000-4000-8000-000000000001', 'admin'), ('98700000-0000-4000-8000-000000000003', 'admin');
insert into public.guideline_versions (id, name, version, effective_date, file_name, organization_id, added_at, storage_path, index_path, draft_id)
values
  ('98700000-0000-4000-8000-0000000000c1', 'SFDA GVP', '3.1', current_date - 2, 'gvp31.pdf', '98700000-0000-4000-8000-0000000000aa',
   now() - interval '2 days', '98700000-0000-4000-8000-0000000000aa/files/98700000-0000-4000-8000-0000000000f1.pdf',
   '98700000-0000-4000-8000-0000000000aa/versions/98700000-0000-4000-8000-0000000000d1', '98700000-0000-4000-8000-0000000000d1'),
  ('98700000-0000-4000-8000-0000000000c2', 'SFDA GVP', '3.2', current_date - 1, 'gvp32.pdf', '98700000-0000-4000-8000-0000000000aa',
   now() - interval '1 day', null, '98700000-0000-4000-8000-0000000000aa/versions/98700000-0000-4000-8000-0000000000d2', '98700000-0000-4000-8000-0000000000d2');
insert into public.guideline_requirements (id, guideline_version_id, code, module, section, section_title, short_title, page, summary, organization_id)
values
  ('98700000-0000-4000-8000-0000000000e1', '98700000-0000-4000-8000-0000000000c1', 'R1', 'Module I', 'I.B.1', 'Title', 'Short', 1, 'Summary', '98700000-0000-4000-8000-0000000000aa'),
  ('98700000-0000-4000-8000-0000000000e2', '98700000-0000-4000-8000-0000000000c1', 'R2', 'Module I', 'I.B.2', 'Title', 'Short', 2, 'Summary', '98700000-0000-4000-8000-0000000000aa'),
  ('98700000-0000-4000-8000-0000000000e3', '98700000-0000-4000-8000-0000000000c2', 'R1', 'Module I', 'I.B.1', 'Title', 'Short', 1, 'Summary', '98700000-0000-4000-8000-0000000000aa');
insert into public.sample_findings (guideline_version_id, requirement_id, position, result, justification, organization_id)
values ('98700000-0000-4000-8000-0000000000c1', '98700000-0000-4000-8000-0000000000e1', 1, 'compliant', 'Sample', '98700000-0000-4000-8000-0000000000aa');
set constraints all immediate;
set constraints all deferred;

do $$
declare
  del_org constant uuid := '98700000-0000-4000-8000-0000000000aa';
  admin constant uuid := '98700000-0000-4000-8000-000000000001';
  staff constant uuid := '98700000-0000-4000-8000-000000000002';
  med_admin constant uuid := '98700000-0000-4000-8000-000000000003';
  old_version constant uuid := '98700000-0000-4000-8000-0000000000c1';
  current_version constant uuid := '98700000-0000-4000-8000-0000000000c2';
  medcare uuid := (select organization_id from public.profiles where id = '98700000-0000-4000-8000-000000000003');
  med_used uuid;
  v_result jsonb;
  v_row public.guideline_versions;
begin
  assert public.current_guideline_version(del_org) = current_version, 'Del Org''s current version is 3.2';

  -- ---------- used_by_checks ----------
  perform pg_temp.act_as(admin);
  select * into v_row from public.guideline_versions where id = old_version;
  assert public.used_by_checks(v_row) = false, '3.1: no check used it';
  -- Another organization's row is never reported as used (nor read).
  perform pg_temp.act_as(med_admin);
  assert public.used_by_checks(v_row) = false, 'not for MedCare''s Admin';
  -- A version a check used, whatever the check's status (MedCare's seed, when it has checks).
  perform pg_temp.as_owner();
  select c.guideline_version_id into med_used from public.compliance_checks c where c.organization_id = medcare limit 1;
  if med_used is not null then
    perform pg_temp.act_as(med_admin);
    select * into v_row from public.guideline_versions where id = med_used;
    assert public.used_by_checks(v_row), 'MedCare''s checked version is used';
  end if;

  -- ---------- Who may delete, and which version ----------
  perform pg_temp.act_as(staff);
  perform pg_temp.expect_error(format('select public.delete_guideline_version(%L)', old_version), '42501');
  perform pg_temp.act_as(med_admin);
  perform pg_temp.expect_error(format('select public.delete_guideline_version(%L)', old_version), 'P0002');
  perform pg_temp.act_as(admin);
  perform pg_temp.expect_error(format('select public.delete_guideline_version(%L)', current_version), '23514', 'current');
  if med_used is not null then
    -- Made not current first (a newer MedCare version), so only 'used' refuses it.
    perform pg_temp.as_owner();
    insert into public.guideline_versions (name, version, effective_date, file_name, organization_id, added_at)
    values ('SFDA GVP', '99.0', current_date, 'gvp99.pdf', medcare, now());
    perform pg_temp.act_as(med_admin);
    if public.current_guideline_version(medcare) <> med_used then
      perform pg_temp.expect_error(format('select public.delete_guideline_version(%L)', med_used), '23514', 'used');
    end if;
  end if;

  -- ---------- Deleting 3.1 ----------
  perform pg_temp.act_as(admin);
  -- Its index folder is still in use: not removable yet.
  assert not public.is_unused_guideline_index_path(del_org || '/versions/98700000-0000-4000-8000-0000000000d1/units.json'), '3.1''s index is in use';
  v_result := public.delete_guideline_version(old_version);
  assert v_result ->> 'outcome' = 'deleted', 'deleted';
  assert v_result ->> 'storage_path' = del_org || '/files/98700000-0000-4000-8000-0000000000f1.pdf', 'its PDF, for the browser to remove';
  assert v_result ->> 'index_path' = del_org || '/versions/98700000-0000-4000-8000-0000000000d1', 'its index, for the browser to remove';
  assert public.is_unused_guideline_index_path(del_org || '/versions/98700000-0000-4000-8000-0000000000d1/units.json'), 'now removable';
  assert not public.is_unused_guideline_index_path(del_org || '/versions/98700000-0000-4000-8000-0000000000d2/units.json'), '3.2''s index stays';
  assert public.is_unused_guideline_path(del_org || '/files/98700000-0000-4000-8000-0000000000f1.pdf'), 'its PDF is removable';
  perform pg_temp.as_owner();
  assert not exists (select 1 from public.guideline_versions where id = old_version), 'the version is gone';
  assert not exists (select 1 from public.guideline_requirements where guideline_version_id = old_version), 'with its requirements';
  assert not exists (select 1 from public.sample_findings where guideline_version_id = old_version), 'and its sample findings';
  assert exists (select 1 from public.guideline_requirements where guideline_version_id = current_version), '3.2''s requirements stay';
  assert public.current_guideline_version(del_org) = current_version, '3.2 is still current';
  assert exists (select 1 from public.organization_management_audit a
                 where a.action = 'delete-guideline-version' and a.entity_id = old_version::text and a.actor_id = admin), 'audited';
  -- Once only.
  perform pg_temp.act_as(admin);
  perform pg_temp.expect_error(format('select public.delete_guideline_version(%L)', old_version), 'P0002');
  -- Another organization's index folder is never removable.
  perform pg_temp.act_as(med_admin);
  assert not public.is_unused_guideline_index_path(del_org || '/versions/98700000-0000-4000-8000-0000000000d1/units.json'), 'not MedCare''s to remove';
  perform pg_temp.as_owner();
end;
$$;

rollback;
