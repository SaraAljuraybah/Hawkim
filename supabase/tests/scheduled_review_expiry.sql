-- Only for a disposable LOCAL database with all migrations, never the shared Supabase project.
-- Everything is rolled back at the end.
-- 20261212120000_scheduled_review_expiry.sql: expire_all_due_requests() (the pg_cron job, run as the
-- database owner) expires a pending request past its response deadline exactly as expire_due_requests
-- does (status, expired_at, one 'review-expired' event for the main author and the reviewer), leaves the
-- rest alone, and never adds a second event when the browser or the job runs again.
-- Run without that migration, this test must fail (the function doesn't exist).
begin;
set local plpgsql.check_asserts = on;

create function pg_temp.org_folder() returns text
language sql stable security definer as $$ select o.id::text from public.organizations o order by o.created_at, o.id limit 1 $$;
grant execute on function pg_temp.org_folder() to public;

create function pg_temp.request_of(p_round uuid, p_reviewer uuid) returns public.review_requests
language sql security definer set search_path = '' as $$
  select q.* from public.review_requests q where q.round_id = p_round and q.reviewer_id = p_reviewer order by q.seq desc limit 1
$$;
create function pg_temp.expired_events(p_sop uuid) returns integer
language sql security definer set search_path = '' as $$
  select count(*)::integer from public.timeline_events e where e.sop_id = p_sop and e.type = 'review-expired'
$$;

insert into public.departments (id, name, initials, division_id) values ('sre-home', 'Scheduled Expiry', 'SE', 'rnd');
insert into auth.users (id) select ('c5e00000-0000-4000-8000-' || lpad(n::text, 12, '0'))::uuid from generate_series(1, 5) n;
insert into public.profiles (id, full_name, email, initials, department_id)
select ('c5e00000-0000-4000-8000-' || lpad(n::text, 12, '0'))::uuid, 'Person ' || n, 'sre-' || n || '@test.invalid', 'PE', 'sre-home'
from generate_series(1, 5) n;
insert into public.user_roles (user_id, role) values ('c5e00000-0000-4000-8000-000000000001', 'author');
insert into public.user_roles (user_id, role)
select ('c5e00000-0000-4000-8000-' || lpad(n::text, 12, '0'))::uuid, 'reviewer'::public.app_role from generate_series(2, 5) n;
insert into storage.objects (bucket_id, name, owner_id, metadata)
values ('sop-files', pg_temp.org_folder() || '/c5e00000-0000-4000-8000-000000000001/c5e10000-0000-4000-8000-000000000001.pdf',
        'c5e00000-0000-4000-8000-000000000001', '{"mimetype":"application/pdf","size":123}'::jsonb);

do $$
declare
  author constant uuid := 'c5e00000-0000-4000-8000-000000000001';
  r1 constant uuid := 'c5e00000-0000-4000-8000-000000000002';
  r2 constant uuid := 'c5e00000-0000-4000-8000-000000000003';
  r3 constant uuid := 'c5e00000-0000-4000-8000-000000000004';
  r4 constant uuid := 'c5e00000-0000-4000-8000-000000000005';
  sop uuid;
  round1 uuid;
  req public.review_requests;
  expired integer;
begin
  -- ---------- The job exists and only the database can run it ----------
  assert (select count(*) from cron.job j where j.jobname = 'hawkim-expire-review-requests'
          and j.schedule = '*/15 * * * *' and j.command = 'select public.expire_all_due_requests()' and j.active) = 1,
    'One active job, every 15 minutes';
  assert not has_function_privilege('authenticated', 'public.expire_all_due_requests()', 'EXECUTE')
     and not has_function_privilege('anon', 'public.expire_all_due_requests()', 'EXECUTE'),
    'The browser can''t call it';

  -- ---------- Fixture: r1, r2 and r4 unanswered, r3 accepted ----------
  set local role authenticated;
  perform set_config('request.jwt.claim.sub', author::text, true);
  sop := public.create_sop('Scheduled expiry', 'Description', 'sre-home',
    pg_temp.org_folder() || '/' || author || '/c5e10000-0000-4000-8000-000000000001.pdf', 'Procedure.pdf');
  round1 := public.submit_for_review(sop, array[r1, r2, r3, r4], null, 3, null);
  perform set_config('request.jwt.claim.sub', r3::text, true);
  perform public.accept_review((pg_temp.request_of(round1, r3)).id);
  reset role;

  req := pg_temp.request_of(round1, r1);
  assert req.response_due_at = public.hawkim_review_response_due_at(req.assigned_at), 'The Riyadh working-day deadline is saved when sent';
  assert public.expire_all_due_requests() >= 0 and (pg_temp.request_of(round1, r1)).status = 'pending',
    'Nothing expires before its deadline';

  -- The deadlines of r1, r2 and r3 passed yesterday; r4's is still ahead.
  update public.review_requests
  set response_due_date = public.hawkim_riyadh_date(now()) - 1,
      response_due_at = public.hawkim_riyadh_end_of_day(public.hawkim_riyadh_date(now()) - 1)
  where round_id = round1 and reviewer_id in (r1, r2, r3);

  -- ---------- The job (as the database owner, like pg_cron) ----------
  expired := public.expire_all_due_requests();
  assert expired >= 2, 'It reports the requests it expired';
  req := pg_temp.request_of(round1, r1);
  assert req.status = 'expired' and req.expired_at = req.response_due_at and req.withdrawn_at is null, 'r1 expired, dated at its deadline';
  req := pg_temp.request_of(round1, r2);
  assert req.status = 'expired' and req.expired_at = req.response_due_at, 'r2 expired, dated at its deadline';
  assert (pg_temp.request_of(round1, r3)).status = 'accepted', 'An accepted request never expires';
  assert (pg_temp.request_of(round1, r4)).status = 'pending', 'A request before its deadline stays pending';
  assert pg_temp.expired_events(sop) = 2, 'One event per expired request';
  assert (select count(*) from public.timeline_events e where e.sop_id = sop and e.type = 'review-expired' and e.actor_id is null
          and e.recipient_ids = array[author, r1] and e.created_at = (pg_temp.request_of(round1, r1)).response_due_at) = 1,
    'By System, for the main author and the reviewer, at the deadline (as expire_due_requests does)';
  assert (select bool_and(e.organization_id = s.organization_id) from public.timeline_events e join public.sops s on s.id = e.sop_id
          where e.sop_id = sop and e.type = 'review-expired'), 'The events belong to the SOP''s organization';
  assert (select r.status from public.review_rounds r where r.id = round1) = 'open', 'The round waits for r3 and r4';

  -- ---------- No duplicates: the browser, then the job, again ----------
  set local role authenticated;
  perform set_config('request.jwt.claim.sub', author::text, true);
  perform public.expire_due_requests(sop);
  reset role;
  assert pg_temp.expired_events(sop) = 2, 'The browser finds nothing more to expire';
  perform public.expire_all_due_requests();
  assert pg_temp.expired_events(sop) = 2, 'A second run adds nothing';

  -- And the other way round: the browser first, then the job.
  update public.review_requests
  set response_due_date = public.hawkim_riyadh_date(now()) - 1,
      response_due_at = public.hawkim_riyadh_end_of_day(public.hawkim_riyadh_date(now()) - 1)
  where round_id = round1 and reviewer_id = r4;
  set local role authenticated;
  perform public.expire_due_requests(sop);
  reset role;
  assert (pg_temp.request_of(round1, r4)).status = 'expired' and pg_temp.expired_events(sop) = 3, 'The browser expires r4';
  perform public.expire_all_due_requests();
  assert pg_temp.expired_events(sop) = 3, 'The job doesn''t expire r4 again';
end;
$$;

rollback;
