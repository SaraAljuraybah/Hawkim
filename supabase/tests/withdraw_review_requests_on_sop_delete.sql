-- Tests for 20261202120000_withdraw_review_requests_on_sop_delete.sql: deleting an in-review SOP withdraws
-- its pending and accepted review requests first and keeps the justification for their reviewers
-- (my_closed_review_requests); drafts are deleted as before, approved SOPs are refused, published ones
-- are left as they were. delete_sop is called as service_role, as the delete-sop Edge Function does.
-- Only for a disposable LOCAL database with every migration and the seed applied; never the shared
-- project. Everything is rolled back.
begin;
set local plpgsql.check_asserts = on;

create function pg_temp.expect_error(p_sql text, p_state text) returns void
language plpgsql as $$
declare rejected boolean := false;
begin
  begin execute p_sql;
  exception when others then
    if sqlstate <> p_state then raise; end if;
    rejected := true;
  end;
  assert rejected, 'Expected ' || p_state || ' from ' || p_sql;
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
grant execute on function pg_temp.expect_error(text, text), pg_temp.act_as(uuid, text), pg_temp.as_owner() to public;

-- MedCare (the seed's organization), Pharmacovigilance: 1 main author, 2 co-author, 3-6 reviewers.
insert into auth.users (id, email, aud, role)
select ('98600000-0000-4000-8000-' || lpad(n::text, 12, '0'))::uuid, 'withdraw-' || n || '@test.invalid', 'authenticated', 'authenticated'
from generate_series(1, 7) n;
insert into public.profiles (id, full_name, email, initials, department_id, phone, "position")
select ('98600000-0000-4000-8000-' || lpad(n::text, 12, '0'))::uuid, 'Withdraw person ' || n, 'withdraw-' || n || '@test.invalid',
       'WP', 'pharmacovigilance', '+9665123456' || lpad(n::text, 2, '0'), 'Officer'
from generate_series(1, 6) n;
insert into public.user_roles (user_id, role) values
  ('98600000-0000-4000-8000-000000000001', 'author'), ('98600000-0000-4000-8000-000000000002', 'author'),
  ('98600000-0000-4000-8000-000000000003', 'reviewer'), ('98600000-0000-4000-8000-000000000004', 'reviewer'),
  ('98600000-0000-4000-8000-000000000005', 'reviewer'), ('98600000-0000-4000-8000-000000000006', 'reviewer');

-- Another organization: 7, a reviewer there.
insert into public.organizations (id, name) values ('98600000-0000-4000-8000-0000000000aa', 'Withdraw Other');
insert into public.divisions (id, name, organization_id) values ('withdraw-other-division', 'Other Division', '98600000-0000-4000-8000-0000000000aa');
insert into public.departments (id, name, initials, organization_id, division_id)
values ('withdraw-other-pv', 'Pharmacovigilance', 'PV', '98600000-0000-4000-8000-0000000000aa', 'withdraw-other-division');
insert into public.profiles (id, full_name, email, initials, department_id, phone, "position", organization_id)
values ('98600000-0000-4000-8000-000000000007', 'Withdraw other reviewer', 'withdraw-7@test.invalid', 'WO', 'withdraw-other-pv',
        '+966512345699', 'Officer', '98600000-0000-4000-8000-0000000000aa');
insert into public.user_roles (user_id, role) values ('98600000-0000-4000-8000-000000000007', 'reviewer');

-- An SOP of the main author with one version, in Pharmacovigilance.
create function pg_temp.make_sop(p_status public.sop_status, p_title text) returns uuid
language plpgsql as $$
declare new_id uuid := gen_random_uuid();
begin
  insert into public.sops (id, title, department_id, author_id, status, current_version)
  values (new_id, p_title, 'pharmacovigilance', '98600000-0000-4000-8000-000000000001', p_status, 1);
  insert into public.sop_versions (sop_id, version, file_name, file_type, storage_path, file_size, uploaded_by)
  values (new_id, 1, 'v1.pdf', 'pdf', 'withdraw-test/' || new_id || '/1.pdf', 100, '98600000-0000-4000-8000-000000000001');
  insert into public.sop_co_authors (sop_id, user_id, added_by)
  values (new_id, '98600000-0000-4000-8000-000000000002', '98600000-0000-4000-8000-000000000001');
  return new_id;
end;
$$;
-- A review round on version 1 with these reviewers' requests (3 pending, 4 accepted, 5 declined, 6 completed).
create function pg_temp.add_requests(p_sop uuid) returns void
language plpgsql as $$
declare v_round uuid;
begin
  insert into public.review_rounds (sop_id, version, requested_by) values (p_sop, 1, '98600000-0000-4000-8000-000000000001') returning id into v_round;
  insert into public.review_requests (round_id, sop_id, reviewer_id, status, accepted_at, decided_at, decline_reason) values
    (v_round, p_sop, '98600000-0000-4000-8000-000000000003', 'pending', null, null, null),
    (v_round, p_sop, '98600000-0000-4000-8000-000000000004', 'accepted', now(), null, null),
    (v_round, p_sop, '98600000-0000-4000-8000-000000000005', 'declined', null, now(), 'Busy'),
    (v_round, p_sop, '98600000-0000-4000-8000-000000000006', 'completed', now(), now(), null);
end;
$$;

set constraints all immediate;
set constraints all deferred;

do $$
declare
  medcare uuid := (select p.organization_id from public.profiles p where p.id = '98600000-0000-4000-8000-000000000001');
  author constant uuid := '98600000-0000-4000-8000-000000000001';
  coauthor constant uuid := '98600000-0000-4000-8000-000000000002';
  pending_reviewer constant uuid := '98600000-0000-4000-8000-000000000003';
  accepted_reviewer constant uuid := '98600000-0000-4000-8000-000000000004';
  declined_reviewer constant uuid := '98600000-0000-4000-8000-000000000005';
  other_reviewer constant uuid := '98600000-0000-4000-8000-000000000007';
  sop uuid;
  v_code text;
  v_pending_request uuid;
  v_status public.sop_status;
  v_row record;
  v_count integer;
begin
  -- ---------- The table and the functions' grants ----------
  assert (select c.relrowsecurity from pg_class c where c.oid = 'public.withdrawn_review_requests'::regclass), 'RLS is on';
  assert not has_table_privilege('authenticated', 'public.withdrawn_review_requests', 'select'), 'the browser can''t read the table';
  assert not has_table_privilege('anon', 'public.withdrawn_review_requests', 'select'), 'anon can''t read the table';
  assert not has_table_privilege('authenticated', 'public.withdrawn_review_requests', 'insert'), 'the browser can''t write the table';
  assert not has_function_privilege('authenticated', 'public.delete_sop(uuid, uuid, text)', 'execute'), 'authenticated must not call delete_sop';
  assert has_function_privilege('service_role', 'public.delete_sop(uuid, uuid, text)', 'execute'), 'service_role calls delete_sop';
  assert has_function_privilege('authenticated', 'public.my_closed_review_requests()', 'execute'), 'authenticated reads its closed requests';
  assert not has_function_privilege('anon', 'public.my_closed_review_requests()', 'execute'), 'anon must not';

  -- ---------- Draft: deleted as before, nothing withdrawn ----------
  sop := pg_temp.make_sop('draft', 'Withdraw draft');
  perform pg_temp.act_as(null, 'service_role');
  perform public.delete_sop(author, sop, 'No longer needed');
  perform pg_temp.as_owner();
  assert not exists (select 1 from public.sops where id = sop), 'a draft is deleted';
  assert not exists (select 1 from public.withdrawn_review_requests), 'a draft withdraws nothing';

  -- ---------- In review: the requests are withdrawn with the justification, then the SOP is deleted ----------
  sop := pg_temp.make_sop('in-review', 'Withdraw in review');
  perform pg_temp.add_requests(sop);
  v_code := (select s.code from public.sops s where s.id = sop);
  v_pending_request := (select q.id from public.review_requests q where q.sop_id = sop and q.reviewer_id = pending_reviewer);

  -- Refused first, and nothing is withdrawn: a co-author, an empty justification, a running check.
  perform pg_temp.expect_error(format('select public.delete_sop(%L, %L, %L)', coauthor, sop, 'Reason'), '42501');
  perform pg_temp.expect_error(format('select public.delete_sop(%L, %L, %L)', author, sop, '   '), '22023');
  perform pg_temp.expect_error(format('select public.delete_sop(%L, %L, %L)', author, sop, repeat('x', 1001)), '22023');
  insert into public.compliance_checks (sop_id, sop_version, guideline_version_id, engine, triggered_by)
  values (sop, 1, (select g.id from public.guideline_versions g where g.organization_id = medcare limit 1), 'sample', author);
  perform pg_temp.expect_error(format('select public.delete_sop(%L, %L, %L)', author, sop, 'Reason'), '55006');
  delete from public.compliance_checks where sop_id = sop;
  assert not exists (select 1 from public.withdrawn_review_requests), 'a refused delete withdraws nothing';
  assert (select count(*) from public.review_requests where sop_id = sop) = 4, 'a refused delete keeps the requests';

  perform pg_temp.act_as(null, 'service_role');
  perform public.delete_sop(author, sop, '  Replaced by a new SOP  ');
  perform pg_temp.as_owner();
  assert not exists (select 1 from public.sops where id = sop), 'the in-review SOP is deleted';
  assert not exists (select 1 from public.review_requests where sop_id = sop), 'its requests are deleted';
  assert not exists (select 1 from public.review_rounds where sop_id = sop), 'its rounds are deleted';
  assert not exists (select 1 from public.sop_versions where sop_id = sop), 'its versions are deleted';

  -- Only the pending and the accepted requests are withdrawn, each with the trimmed justification.
  assert (select count(*) from public.withdrawn_review_requests) = 2, 'two requests withdrawn';
  for v_row in select * from public.withdrawn_review_requests loop
    assert v_row.organization_id = medcare and v_row.sop_code = v_code and v_row.sop_title = 'Withdraw in review'
      and v_row.version = 1 and v_row.justification = 'Replaced by a new SOP' and v_row.withdrawn_by = author,
      'the withdrawal keeps the SOP, the version and the justification';
    assert (v_row.reviewer_id = pending_reviewer and v_row.status_before = 'pending')
        or (v_row.reviewer_id = accepted_reviewer and v_row.status_before = 'accepted'), 'pending and accepted only';
  end loop;
  assert exists (select 1 from public.withdrawn_review_requests where request_id = v_pending_request), 'the request id is kept';

  -- The reviewer sees the withdrawal and the justification, and can no longer act on the request.
  perform pg_temp.act_as(pending_reviewer);
  select * into v_row from public.my_closed_review_requests();
  assert v_row.request_id = v_pending_request and v_row.status = 'withdrawn' and v_row.reason = 'Replaced by a new SOP'
    and v_row.sop_title = 'Withdraw in review' and v_row.version = 1 and v_row.sop_deleted and v_row.closed_at is not null,
    'the reviewer sees it withdrawn because the SOP was deleted';
  perform pg_temp.expect_error(format('select public.accept_review(%L)', v_pending_request), 'P0002');
  perform pg_temp.expect_error(format('select public.decline_review(%L, %L)', v_pending_request, 'Busy'), 'P0002');
  perform pg_temp.as_owner();

  perform pg_temp.act_as(accepted_reviewer);
  assert (select count(*) from public.my_closed_review_requests() c where c.sop_deleted and c.status = 'withdrawn') = 1, 'accepted reviewer told';
  perform pg_temp.act_as(declined_reviewer);
  assert not exists (select 1 from public.my_closed_review_requests() c where c.sop_deleted), 'a declined reviewer is not told';
  perform pg_temp.as_owner();

  -- Another organization's reviewer never sees a withdrawal of this organization, even one naming them.
  insert into public.withdrawn_review_requests (organization_id, request_id, reviewer_id, sop_code, sop_title, version, status_before, justification)
  values (medcare, gen_random_uuid(), other_reviewer, 'SOP-999', 'Not theirs', 1, 'pending', 'Reason');
  perform pg_temp.act_as(other_reviewer);
  assert not exists (select 1 from public.my_closed_review_requests()), 'another organization sees nothing';
  perform pg_temp.as_owner();
  delete from public.withdrawn_review_requests where reviewer_id = other_reviewer;

  -- ---------- Returned and in-approval: deleted as before, nothing withdrawn ----------
  foreach v_status in array array['returned', 'in-approval']::public.sop_status[] loop
    sop := pg_temp.make_sop(v_status, 'Withdraw ' || v_status);
    perform pg_temp.add_requests(sop);
    v_count := (select count(*) from public.withdrawn_review_requests);
    perform public.delete_sop(author, sop, 'Reason');
    assert not exists (select 1 from public.sops where id = sop), 'a ' || v_status || ' SOP is deleted';
    assert (select count(*) from public.withdrawn_review_requests) = v_count, 'a ' || v_status || ' SOP withdraws nothing';
  end loop;

  -- ---------- Approved: refused with a clear message. Published: left unchanged ----------
  foreach v_status in array array['approved', 'published']::public.sop_status[] loop
    sop := pg_temp.make_sop(v_status, 'Withdraw ' || v_status);
    perform pg_temp.add_requests(sop);
    v_count := (select count(*) from public.withdrawn_review_requests);
    begin
      perform public.delete_sop(author, sop, 'Reason');
      assert false, 'an ' || v_status || ' SOP must be refused';
    exception when check_violation then
      assert sqlerrm = 'An SOP can''t be deleted once it is ' || v_status, 'the message: ' || sqlerrm;
    end;
    assert exists (select 1 from public.sops where id = sop and status = v_status), 'the ' || v_status || ' SOP is kept';
    assert (select count(*) from public.review_requests where sop_id = sop) = 4, 'its requests are kept';
    assert (select count(*) from public.withdrawn_review_requests) = v_count, 'nothing withdrawn';
  end loop;
end;
$$;

rollback;
