-- Only for a disposable LOCAL database with all migrations, never the shared Supabase project.
-- Uses the real RPCs, auth.uid() and RLS. Everything is rolled back at the end.
-- 20261213120000_reviewer_access_and_comments.sql (PBI 30): a pending reviewer sees the SOP and their own
-- request, not the file; an accepted reviewer reads the version and adds, edits and deletes their own
-- comments, private until they Complete or Return; then locked and readable by the main author and
-- co-authors; other reviewers never read them; declined, removed and expired reviewers lose the SOP,
-- whatever their department; Complete notifies the co-authors; the reply to everyone skips private comments.
-- Run without that migration, this test must fail (add_review_comment doesn't exist).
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
create function pg_temp.comment_text(p_id uuid) returns text
language sql security definer set search_path = '' as $$ select c.text from public.sop_comments c where c.id = p_id $$;
-- What the signed-in person can read, through RLS.
create function pg_temp.versions(p_sop uuid) returns integer
language sql as $$ select count(*)::integer from public.sop_versions v where v.sop_id = p_sop $$;
create function pg_temp.requests(p_sop uuid) returns integer
language sql as $$ select count(*)::integer from public.review_requests q where q.sop_id = p_sop $$;
create function pg_temp.comments_by(p_sop uuid, p_writer uuid) returns integer
language sql as $$ select count(*)::integer from public.sop_comments c where c.sop_id = p_sop and c.author_id = p_writer $$;

insert into public.departments (id, name, initials, division_id) values ('rac-home', 'Reviewer Access', 'RA', 'rnd');
insert into auth.users (id) select ('c6a00000-0000-4000-8000-' || lpad(n::text, 12, '0'))::uuid from generate_series(1, 7) n;
insert into public.profiles (id, full_name, email, initials, department_id)
select ('c6a00000-0000-4000-8000-' || lpad(n::text, 12, '0'))::uuid, 'Person ' || n, 'rac-' || n || '@test.invalid', 'PE', 'rac-home'
from generate_series(1, 7) n;
insert into public.user_roles (user_id, role) values ('c6a00000-0000-4000-8000-000000000001', 'author'), ('c6a00000-0000-4000-8000-000000000002', 'author');
insert into public.user_roles (user_id, role)
select ('c6a00000-0000-4000-8000-' || lpad(n::text, 12, '0'))::uuid, 'reviewer'::public.app_role from generate_series(3, 7) n;
insert into storage.objects (bucket_id, name, owner_id, metadata)
values ('sop-files', pg_temp.org_folder() || '/c6a00000-0000-4000-8000-000000000001/c6a10000-0000-4000-8000-000000000001.pdf',
        'c6a00000-0000-4000-8000-000000000001', '{"mimetype":"application/pdf","size":123}'::jsonb);

do $$
declare
  author constant uuid := 'c6a00000-0000-4000-8000-000000000001';
  coauthor constant uuid := 'c6a00000-0000-4000-8000-000000000002';
  r1 constant uuid := 'c6a00000-0000-4000-8000-000000000003';
  r2 constant uuid := 'c6a00000-0000-4000-8000-000000000004';
  r3 constant uuid := 'c6a00000-0000-4000-8000-000000000005';
  r4 constant uuid := 'c6a00000-0000-4000-8000-000000000006';
  r5 constant uuid := 'c6a00000-0000-4000-8000-000000000007';
  file text := pg_temp.org_folder() || '/c6a00000-0000-4000-8000-000000000001/c6a10000-0000-4000-8000-000000000001.pdf';
  sop uuid;
  round1 uuid;
  first_comment uuid;
  second_comment uuid;
  r3_comment uuid;
  closed record;
begin
  set local role authenticated;
  perform set_config('request.jwt.claim.sub', author::text, true);
  sop := public.create_sop('Reviewer access', 'Description', 'rac-home', file, 'Procedure.pdf');
  reset role;
  insert into public.sop_co_authors (sop_id, user_id, added_by) values (sop, coauthor, author);
  set local role authenticated;
  round1 := public.submit_for_review(sop, array[r1, r2, r3, r4, r5], null, null, 'Please check section 3');

  -- ---------- Pending: what they need to decide, not the file ----------
  perform set_config('request.jwt.claim.sub', r1::text, true);
  assert public.can_view_sop(sop) and (select s.title from public.sops s where s.id = sop) = 'Reviewer access', 'A pending reviewer reads the SOP row';
  assert pg_temp.versions(sop) = 0 and not public.can_read_sop_file(file) and not public.can_view_version(sop, 1), 'No version or file before accepting';
  assert pg_temp.requests(sop) = 1 and (select q.reviewer_id from public.review_requests q where q.sop_id = sop) = r1, 'Only their own request (its deadlines)';
  assert (select count(*) from public.review_rounds r where r.sop_id = sop) = 1, 'Their round';
  assert (select e.note from public.timeline_events e where e.sop_id = sop and e.type = 'submitted') = 'Please check section 3', 'The request''s note';
  perform pg_temp.expect_error(format('select public.add_review_comment(%L, %L)', pg_temp.request_of(round1, r1), 'Too early'), '');

  -- ---------- Accepted: the version and its file, and comments ----------
  perform public.accept_review(pg_temp.request_of(round1, r1));
  assert pg_temp.versions(sop) = 1 and public.can_read_sop_file(file), 'Accepted: the version and its file';
  assert pg_temp.requests(sop) = 5, 'Accepted: the whole round, as before';

  first_comment := public.add_review_comment(pg_temp.request_of(round1, r1), '  First point  ');
  second_comment := public.add_review_comment(pg_temp.request_of(round1, r1), 'Second point');
  reset role;
  assert pg_temp.comment_text(first_comment) = 'First point', 'Saved trimmed';
  assert (select c.version = 1 and c.role = 'reviewer' and c.review_request_id = pg_temp.request_of(round1, r1) from public.sop_comments c where c.id = first_comment), 'On the version under review, for this request';
  assert not exists (select 1 from public.timeline_events e where e.sop_id = sop and e.comment_id in (first_comment, second_comment)), 'No notification for a comment while reviewing';
  set local role authenticated;
  perform pg_temp.expect_error(format('select public.add_review_comment(%L, %L)', pg_temp.request_of(round1, r1), '   '), '');
  perform pg_temp.expect_error(format('select public.add_review_comment(%L, %L)', pg_temp.request_of(round1, r1), repeat('x', 1001)), '');
  assert public.add_review_comment(pg_temp.request_of(round1, r1), repeat('x', 1000)) is not null, '1000 characters are allowed';

  -- Edit and delete their own, while accepted.
  perform public.edit_review_comment(first_comment, '  First point, edited  ');
  perform public.delete_review_comment(second_comment);
  reset role;
  assert pg_temp.comment_text(first_comment) = 'First point, edited', 'Edited, trimmed';
  assert pg_temp.comment_text(second_comment) is null, 'Deleted';
  set local role authenticated;
  perform pg_temp.expect_error(format('select public.edit_review_comment(%L, %L)', first_comment, ''), '');
  assert pg_temp.comments_by(sop, r1) = 2, 'The writer reads their own comments';

  -- Private: not the main author, the co-authors or the other reviewers, and nobody else can change them.
  perform set_config('request.jwt.claim.sub', author::text, true);
  assert pg_temp.comments_by(sop, r1) = 0, 'Not the main author before the decision';
  perform set_config('request.jwt.claim.sub', coauthor::text, true);
  assert pg_temp.comments_by(sop, r1) = 0, 'Not a co-author before the decision';
  perform set_config('request.jwt.claim.sub', r3::text, true);
  perform public.accept_review(pg_temp.request_of(round1, r3));
  assert pg_temp.comments_by(sop, r1) = 0, 'Not another reviewer';
  perform pg_temp.expect_error(format('select public.edit_review_comment(%L, %L)', first_comment, 'Mine now'), '');
  perform pg_temp.expect_error(format('select public.delete_review_comment(%L)', first_comment), '');
  r3_comment := public.add_review_comment(pg_temp.request_of(round1, r3), 'r3 draft');

  -- ---------- Complete: comments locked, now read by the main author and co-authors ----------
  perform set_config('request.jwt.claim.sub', r1::text, true);
  perform public.decide_review(pg_temp.request_of(round1, r1), 'completed', 'All good');
  perform pg_temp.expect_error(format('select public.edit_review_comment(%L, %L)', first_comment, 'Later'), 'comment-locked');
  perform pg_temp.expect_error(format('select public.delete_review_comment(%L)', first_comment), 'comment-locked');
  perform pg_temp.expect_error(format('select public.add_review_comment(%L, %L)', pg_temp.request_of(round1, r1), 'Later'), '');
  assert pg_temp.versions(sop) = 1 and public.can_read_sop_file(file), 'Completed: they keep the version they reviewed';
  perform set_config('request.jwt.claim.sub', author::text, true);
  assert pg_temp.comments_by(sop, r1) = 3, 'The main author reads them all once completed (2 while reviewing, 1 with the decision)';
  perform set_config('request.jwt.claim.sub', coauthor::text, true);
  assert pg_temp.comments_by(sop, r1) = 3, 'So do the co-authors';
  assert pg_temp.comments_by(sop, r3) = 0, 'Not r3''s, still reviewing';
  perform set_config('request.jwt.claim.sub', r3::text, true);
  assert pg_temp.comments_by(sop, r1) = 0, 'Other reviewers still don''t';
  reset role;
  assert (select e.recipient_ids = array[author, coauthor] from public.timeline_events e where e.sop_id = sop and e.type = 'review-completed'),
    'Complete notifies the main author and the co-authors';
  set local role authenticated;

  -- ---------- Return ----------
  perform set_config('request.jwt.claim.sub', r5::text, true);
  perform public.accept_review(pg_temp.request_of(round1, r5));
  perform public.decide_review(pg_temp.request_of(round1, r5), 'returned', 'Fix the scope');
  assert pg_temp.versions(sop) = 1, 'Returned: they keep the version they reviewed';

  -- ---------- Declined, removed, expired: no SOP, whatever the department ----------
  perform set_config('request.jwt.claim.sub', r2::text, true);
  perform public.decline_review(pg_temp.request_of(round1, r2), 'Busy');
  assert not public.can_view_sop(sop) and pg_temp.versions(sop) = 0 and not public.can_read_sop_file(file), 'Declined (same department): no access';
  select * into closed from public.my_closed_review_requests() x where x.request_id = pg_temp.request_of(round1, r2);
  assert closed.status = 'declined' and closed.reason = 'Busy', 'They are told through their closed requests';

  perform set_config('request.jwt.claim.sub', author::text, true);
  perform public.remove_reviewer(pg_temp.request_of(round1, r3), 'Not needed');
  perform set_config('request.jwt.claim.sub', r3::text, true);
  assert not public.can_view_sop(sop) and not public.can_read_sop_file(file), 'Removed while reviewing: no access';
  perform set_config('request.jwt.claim.sub', author::text, true);
  assert pg_temp.comments_by(sop, r3) = 0, 'Removed before deciding: their comments stay private';

  reset role;
  update public.review_requests set response_due_date = public.hawkim_riyadh_date(now()) - 1,
    response_due_at = public.hawkim_riyadh_end_of_day(public.hawkim_riyadh_date(now()) - 1)
  where id = pg_temp.request_of(round1, r4);
  set local role authenticated;
  perform public.expire_due_requests(sop);
  perform set_config('request.jwt.claim.sub', r4::text, true);
  assert not public.can_view_sop(sop) and pg_temp.versions(sop) = 0, 'Expired: no access';

  -- ---------- The reply to everyone skips private comments ----------
  perform set_config('request.jwt.claim.sub', author::text, true);
  perform public.respond_to_comments(sop, 'Thanks, updating', null);
  reset role;
  assert (select e.recipient_ids @> array[r1, r5] and not (r3 = any (e.recipient_ids)) from public.timeline_events e
          where e.sop_id = sop and e.type = 'response' and e.review_request_id is null),
    'The reply goes to the reviewers whose comments the author reads, not r3';

  -- ---------- Grants ----------
  assert has_function_privilege('authenticated', 'public.add_review_comment(uuid,text)', 'EXECUTE')
     and has_function_privilege('authenticated', 'public.edit_review_comment(uuid,text)', 'EXECUTE')
     and has_function_privilege('authenticated', 'public.delete_review_comment(uuid)', 'EXECUTE'), 'Signed-in users call them (they check who)';
  assert not has_function_privilege('authenticated', 'public.own_review_comment(uuid)', 'EXECUTE')
     and not has_function_privilege('anon', 'public.add_review_comment(uuid,text)', 'EXECUTE'), 'Internal helper; nothing for anonymous callers';
end;
$$;

rollback;
