-- Only for a disposable LOCAL database with all migrations, never the shared Supabase project.
-- Uses the real RPCs, auth.uid() and RLS. Everything is rolled back at the end.
-- 20261213130000_review_extension_requests.sql (PBI 31 / PBI 32): an accepted reviewer asks for a later
-- review deadline (a working day after the current deadline, with a reason); one open request at a time;
-- only the main author accepts (the deadline moves exactly as Edit Review Deadline moves it) or rejects
-- (with a justification); the reviewer, the main author and co-authors read them, other reviewers don't;
-- an open request is cancelled when the review ends for it.
-- Run without that migration, this test must fail (request_review_extension doesn't exist).
begin;
set local plpgsql.check_asserts = on;

create function pg_temp.org_folder() returns text
language sql stable security definer as $$ select o.id::text from public.organizations o order by o.created_at, o.id limit 1 $$;
grant execute on function pg_temp.org_folder() to public;

create function pg_temp.expect_error(p_sql text, p_hint text) returns void
language plpgsql as $$
declare
  rejected boolean := false;
  hint text;
begin
  begin execute p_sql;
  exception when others then
    get stacked diagnostics hint = pg_exception_hint;
    if coalesce(hint, '') <> p_hint then raise; end if;
    rejected := true;
  end;
  assert rejected, 'Expected a refusal from ' || p_sql;
end;
$$;

-- Read as the database owner.
create function pg_temp.request_of(p_round uuid, p_reviewer uuid) returns uuid
language sql security definer set search_path = '' as $$
  select q.id from public.review_requests q where q.round_id = p_round and q.reviewer_id = p_reviewer order by q.seq desc limit 1
$$;
create function pg_temp.due_at(p_request uuid) returns timestamptz
language sql security definer set search_path = '' as $$ select q.review_due_at from public.review_requests q where q.id = p_request $$;
create function pg_temp.extension_status(p_id uuid) returns text
language sql security definer set search_path = '' as $$ select e.status from public.review_extension_requests e where e.id = p_id $$;
-- What the signed-in person can read, through RLS.
create function pg_temp.extensions(p_sop uuid) returns integer
language sql as $$ select count(*)::integer from public.review_extension_requests e where e.sop_id = p_sop $$;

insert into public.departments (id, name, initials, division_id) values ('rex-home', 'Review Extensions', 'RX', 'rnd');
insert into auth.users (id) select ('c7a00000-0000-4000-8000-' || lpad(n::text, 12, '0'))::uuid from generate_series(1, 5) n;
insert into public.profiles (id, full_name, email, initials, department_id)
select ('c7a00000-0000-4000-8000-' || lpad(n::text, 12, '0'))::uuid, 'Person ' || n, 'rex-' || n || '@test.invalid', 'PE', 'rex-home'
from generate_series(1, 5) n;
insert into public.user_roles (user_id, role) values ('c7a00000-0000-4000-8000-000000000001', 'author'), ('c7a00000-0000-4000-8000-000000000002', 'author');
insert into public.user_roles (user_id, role)
select ('c7a00000-0000-4000-8000-' || lpad(n::text, 12, '0'))::uuid, 'reviewer'::public.app_role from generate_series(3, 5) n;
insert into storage.objects (bucket_id, name, owner_id, metadata)
values ('sop-files', pg_temp.org_folder() || '/c7a00000-0000-4000-8000-000000000001/c7a10000-0000-4000-8000-000000000001.pdf',
        'c7a00000-0000-4000-8000-000000000001', '{"mimetype":"application/pdf","size":123}'::jsonb);

do $$
declare
  author constant uuid := 'c7a00000-0000-4000-8000-000000000001';
  coauthor constant uuid := 'c7a00000-0000-4000-8000-000000000002';
  r1 constant uuid := 'c7a00000-0000-4000-8000-000000000003';
  r2 constant uuid := 'c7a00000-0000-4000-8000-000000000004';
  r3 constant uuid := 'c7a00000-0000-4000-8000-000000000005';
  file text := pg_temp.org_folder() || '/c7a00000-0000-4000-8000-000000000001/c7a10000-0000-4000-8000-000000000001.pdf';
  sop uuid;
  round1 uuid;
  q1 uuid;
  q2 uuid;
  q3 uuid;
  later date;
  much_later date;
  friday date;
  first_ext uuid;
  second_ext uuid;
  third_ext uuid;
  r2_ext uuid;
  r3_ext uuid;
  before_due timestamptz;
begin
  set local role authenticated;
  perform set_config('request.jwt.claim.sub', author::text, true);
  sop := public.create_sop('Review extensions', 'Description', 'rex-home', file, 'Procedure.pdf');
  reset role;
  insert into public.sop_co_authors (sop_id, user_id, added_by) values (sop, coauthor, author);
  set local role authenticated;
  -- Five working days to review once accepted.
  round1 := public.submit_for_review(sop, array[r1, r2, r3], null, 5, null);
  q1 := pg_temp.request_of(round1, r1);
  q2 := pg_temp.request_of(round1, r2);
  q3 := pg_temp.request_of(round1, r3);

  later := public.hawkim_add_working_days(public.hawkim_riyadh_date(now()), 8);
  much_later := public.hawkim_add_working_days(public.hawkim_riyadh_date(now()), 12);
  friday := later + ((5 - extract(isodow from later)::integer + 7) % 7);

  -- ---------- Only while accepted ----------
  perform set_config('request.jwt.claim.sub', r1::text, true);
  perform pg_temp.expect_error(format('select public.request_review_extension(%L, %L, %L)', q1, later, 'More time'), 'extension-unavailable');
  perform public.accept_review(q1);
  perform set_config('request.jwt.claim.sub', r2::text, true);
  perform public.accept_review(q2);
  perform set_config('request.jwt.claim.sub', r3::text, true);
  perform public.accept_review(q3);

  -- ---------- The date and the reason ----------
  perform set_config('request.jwt.claim.sub', r1::text, true);
  perform pg_temp.expect_error(format('select public.request_review_extension(%L, %L, %L)', q1, friday, 'More time'), 'extension-date');
  perform pg_temp.expect_error(format('select public.request_review_extension(%L, %L, %L)', q1, public.hawkim_riyadh_date(pg_temp.due_at(q1)), 'More time'), 'extension-date');
  perform pg_temp.expect_error(format('select public.request_review_extension(%L, %L, %L)', q1, later, '   '), '');
  perform pg_temp.expect_error(format('select public.request_review_extension(%L, %L, %L)', q1, later, repeat('x', 1001)), '');
  -- Someone else's request.
  perform set_config('request.jwt.claim.sub', r2::text, true);
  perform pg_temp.expect_error(format('select public.request_review_extension(%L, %L, %L)', q1, later, 'More time'), '');

  perform set_config('request.jwt.claim.sub', r1::text, true);
  first_ext := public.request_review_extension(q1, later, '  Need more time  ');
  reset role;
  assert (select e.reason = 'Need more time' and e.status = 'pending' and e.requested_due_date = later
            and e.requested_due_at = public.hawkim_riyadh_end_of_day(later) and e.previous_review_due_at = pg_temp.due_at(q1)
          from public.review_extension_requests e where e.id = first_ext), 'Saved trimmed, end of that day in Riyadh, with the deadline it extends';
  set local role authenticated;
  -- One open request at a time.
  perform pg_temp.expect_error(format('select public.request_review_extension(%L, %L, %L)', q1, much_later, 'Again'), 'extension-open');

  -- ---------- Who reads it ----------
  assert pg_temp.extensions(sop) = 1, 'The reviewer who asked';
  perform set_config('request.jwt.claim.sub', author::text, true);
  assert pg_temp.extensions(sop) = 1, 'The main author';
  perform set_config('request.jwt.claim.sub', coauthor::text, true);
  assert pg_temp.extensions(sop) = 1, 'A co-author';
  perform set_config('request.jwt.claim.sub', r2::text, true);
  assert pg_temp.extensions(sop) = 0, 'Not another reviewer';

  -- ---------- Only the main author answers ----------
  perform set_config('request.jwt.claim.sub', coauthor::text, true);
  perform pg_temp.expect_error(format('select public.accept_review_extension(%L)', first_ext), '');
  perform pg_temp.expect_error(format('select public.reject_review_extension(%L, %L)', first_ext, 'No'), '');
  perform set_config('request.jwt.claim.sub', r1::text, true);
  perform pg_temp.expect_error(format('select public.accept_review_extension(%L)', first_ext), '');

  -- Reject: a justification is required.
  perform set_config('request.jwt.claim.sub', author::text, true);
  perform pg_temp.expect_error(format('select public.reject_review_extension(%L, %L)', first_ext, '  '), '');
  perform pg_temp.expect_error(format('select public.reject_review_extension(%L, %L)', first_ext, repeat('x', 1001)), '');
  before_due := pg_temp.due_at(q1);
  perform public.reject_review_extension(first_ext, '  The release date is fixed  ');
  reset role;
  assert (select e.status = 'rejected' and e.justification = 'The release date is fixed' and e.decided_by = author and e.decided_at is not null
          from public.review_extension_requests e where e.id = first_ext), 'Rejected, with the trimmed justification';
  assert pg_temp.due_at(q1) = before_due, 'The deadline is unchanged';
  set local role authenticated;
  perform pg_temp.expect_error(format('select public.accept_review_extension(%L)', first_ext), 'extension-closed');

  -- After a rejection the reviewer can ask again; the author accepts.
  perform set_config('request.jwt.claim.sub', r1::text, true);
  assert (select e.justification from public.review_extension_requests e where e.id = first_ext) = 'The release date is fixed', 'The reviewer reads the justification';
  second_ext := public.request_review_extension(q1, later, 'Still need more time');
  perform set_config('request.jwt.claim.sub', author::text, true);
  perform public.accept_review_extension(second_ext);
  reset role;
  assert pg_temp.extension_status(second_ext) = 'accepted', 'Accepted';
  assert pg_temp.due_at(q1) = public.hawkim_riyadh_end_of_day(later), 'The review deadline is the requested date';
  assert (select q.review_due_date = later and q.review_duration_days = public.hawkim_working_days_between(public.hawkim_riyadh_date(q.accepted_at), later)
          from public.review_requests q where q.id = q1), 'Saved as Edit Review Deadline saves it';
  assert (select count(*) from public.timeline_events e
          where e.review_request_id = q1 and e.type = 'review-deadline-changed' and e.recipient_ids = array[r1]
            and e.previous_review_due_at = before_due and e.new_review_due_at = public.hawkim_riyadh_end_of_day(later)) = 1,
         'The same event (and notification) as Edit Review Deadline';
  set local role authenticated;

  -- The author moved the deadline past a request meanwhile: it can't be accepted, only rejected.
  perform set_config('request.jwt.claim.sub', r1::text, true);
  third_ext := public.request_review_extension(q1, much_later, 'A bit more');
  perform set_config('request.jwt.claim.sub', author::text, true);
  perform public.change_review_deadline(q1, public.hawkim_working_days_between(public.hawkim_riyadh_date(now()), much_later) + 2);
  perform pg_temp.expect_error(format('select public.accept_review_extension(%L)', third_ext), 'extension-not-later');
  perform public.reject_review_extension(third_ext, 'Already extended');

  -- ---------- Cancelled when the review ends for the request ----------
  -- Complete.
  perform set_config('request.jwt.claim.sub', r1::text, true);
  first_ext := public.request_review_extension(q1, public.hawkim_add_working_days(public.hawkim_riyadh_date(pg_temp.due_at(q1)), 1), 'One more day');
  perform public.decide_review(q1, 'completed', null);
  reset role;
  assert pg_temp.extension_status(first_ext) = 'cancelled', 'Completing cancels an open request';
  set local role authenticated;
  -- Removed.
  perform set_config('request.jwt.claim.sub', r2::text, true);
  r2_ext := public.request_review_extension(q2, later, 'More time');
  perform set_config('request.jwt.claim.sub', author::text, true);
  perform public.remove_reviewer(q2, 'No longer needed');
  reset role;
  assert pg_temp.extension_status(r2_ext) = 'cancelled', 'Removing the reviewer cancels it';
  set local role authenticated;
  perform pg_temp.expect_error(format('select public.accept_review_extension(%L)', r2_ext), 'extension-closed');
  -- Return.
  perform set_config('request.jwt.claim.sub', r3::text, true);
  r3_ext := public.request_review_extension(q3, later, 'More time');
  perform public.decide_review(q3, 'returned', 'Please fix section 2');
  reset role;
  assert pg_temp.extension_status(r3_ext) = 'cancelled', 'Returning cancels it';
  set local role authenticated;
  perform pg_temp.expect_error(format('select public.request_review_extension(%L, %L, %L)', q3, later, 'More'), '');

  -- ---------- Not callable by anon; internal helpers not callable at all ----------
  reset role;
  assert not has_function_privilege('anon', 'public.request_review_extension(uuid, date, text)', 'execute'), 'anon cannot ask';
  assert not has_function_privilege('authenticated', 'public.open_extension_request(uuid)', 'execute'), 'Internal';
  assert not has_function_privilege('authenticated', 'public.hawkim_working_days_between(date, date)', 'execute'), 'Internal';
  assert not has_function_privilege('authenticated', 'public.cancel_extensions_of_sop()', 'execute'), 'Internal';
  assert not has_table_privilege('authenticated', 'public.review_extension_requests', 'insert'), 'Written only through the functions';
  assert public.hawkim_working_days_between('2026-12-10', '2026-12-13') = 1, 'Thursday to Sunday: only Sunday counts';
end;
$$;

rollback;
