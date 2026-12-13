-- Only for a disposable LOCAL database with all migrations, never the shared Supabase project.
-- Uses the real RPCs, auth.uid() and RLS. Everything is rolled back at the end.
-- 20261213140000_reply_to_reviewer_comments.sql (PBI 33): the main author or a co-author replies to one
-- reviewer who left only comments while reviewing, once that reviewer completed; not before they decide
-- (the comments are still private), not to a reviewer who left nothing, not to a removed one.
-- Run without that migration, the reply to a reviewer without a decision comment is refused and this test fails.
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

create function pg_temp.request_of(p_round uuid, p_reviewer uuid) returns uuid
language sql security definer set search_path = '' as $$
  select q.id from public.review_requests q where q.round_id = p_round and q.reviewer_id = p_reviewer order by q.seq desc limit 1
$$;
create function pg_temp.replies_to(p_request uuid) returns integer
language sql security definer set search_path = '' as $$
  select count(*)::integer from public.timeline_events e where e.type = 'response' and e.review_request_id = p_request
$$;

insert into public.departments (id, name, initials, division_id) values ('rrc-home', 'Reply Reviewers', 'RR', 'rnd');
insert into auth.users (id) select ('c8a00000-0000-4000-8000-' || lpad(n::text, 12, '0'))::uuid from generate_series(1, 5) n;
insert into public.profiles (id, full_name, email, initials, department_id)
select ('c8a00000-0000-4000-8000-' || lpad(n::text, 12, '0'))::uuid, 'Person ' || n, 'rrc-' || n || '@test.invalid', 'PE', 'rrc-home'
from generate_series(1, 5) n;
insert into public.user_roles (user_id, role) values ('c8a00000-0000-4000-8000-000000000001', 'author'), ('c8a00000-0000-4000-8000-000000000002', 'author');
insert into public.user_roles (user_id, role)
select ('c8a00000-0000-4000-8000-' || lpad(n::text, 12, '0'))::uuid, 'reviewer'::public.app_role from generate_series(3, 5) n;
insert into storage.objects (bucket_id, name, owner_id, metadata)
values ('sop-files', pg_temp.org_folder() || '/c8a00000-0000-4000-8000-000000000001/c8a10000-0000-4000-8000-000000000001.pdf',
        'c8a00000-0000-4000-8000-000000000001', '{"mimetype":"application/pdf","size":123}'::jsonb);

do $$
declare
  author constant uuid := 'c8a00000-0000-4000-8000-000000000001';
  coauthor constant uuid := 'c8a00000-0000-4000-8000-000000000002';
  r1 constant uuid := 'c8a00000-0000-4000-8000-000000000003';
  r2 constant uuid := 'c8a00000-0000-4000-8000-000000000004';
  r3 constant uuid := 'c8a00000-0000-4000-8000-000000000005';
  file text := pg_temp.org_folder() || '/c8a00000-0000-4000-8000-000000000001/c8a10000-0000-4000-8000-000000000001.pdf';
  sop uuid;
  round1 uuid;
begin
  set local role authenticated;
  perform set_config('request.jwt.claim.sub', author::text, true);
  sop := public.create_sop('Reply to reviewers', 'Description', 'rrc-home', file, 'Procedure.pdf');
  reset role;
  insert into public.sop_co_authors (sop_id, user_id, added_by) values (sop, coauthor, author);
  set local role authenticated;
  round1 := public.submit_for_review(sop, array[r1, r2, r3], null, null, null);

  -- r1: comments while reviewing only; r2: accepted with a draft comment; r3: completes with nothing.
  perform set_config('request.jwt.claim.sub', r1::text, true);
  perform public.accept_review(pg_temp.request_of(round1, r1));
  perform public.add_review_comment(pg_temp.request_of(round1, r1), 'Section 2 is unclear');
  perform set_config('request.jwt.claim.sub', r2::text, true);
  perform public.accept_review(pg_temp.request_of(round1, r2));
  perform public.add_review_comment(pg_temp.request_of(round1, r2), 'Still private');
  perform set_config('request.jwt.claim.sub', r3::text, true);
  perform public.accept_review(pg_temp.request_of(round1, r3));
  perform public.decide_review(pg_temp.request_of(round1, r3), 'completed', null);

  -- Before r1 decides, their comments are private: no reply to them.
  perform set_config('request.jwt.claim.sub', author::text, true);
  perform pg_temp.expect_error(format('select public.respond_to_comments(%L, %L, %L)', sop, 'Thanks', pg_temp.request_of(round1, r1)), 'response-not-available');

  perform set_config('request.jwt.claim.sub', r1::text, true);
  perform public.decide_review(pg_temp.request_of(round1, r1), 'completed', null);

  -- Now the author and a co-author can reply to r1 alone.
  perform set_config('request.jwt.claim.sub', author::text, true);
  perform public.respond_to_comments(sop, '  Fixed in the next version  ', pg_temp.request_of(round1, r1));
  perform set_config('request.jwt.claim.sub', coauthor::text, true);
  perform public.respond_to_comments(sop, 'Agreed', pg_temp.request_of(round1, r1));
  reset role;
  assert pg_temp.replies_to(pg_temp.request_of(round1, r1)) = 2, 'Two replies to r1';
  assert (select bool_and(e.recipient_ids = array[r1]) and bool_or(e.note = 'Fixed in the next version')
          from public.timeline_events e where e.type = 'response' and e.review_request_id = pg_temp.request_of(round1, r1)),
         'Addressed to r1 only, trimmed';
  set local role authenticated;

  -- r2 is still reviewing, r3 left nothing: refused. The length rule is unchanged.
  perform set_config('request.jwt.claim.sub', author::text, true);
  perform pg_temp.expect_error(format('select public.respond_to_comments(%L, %L, %L)', sop, 'Thanks', pg_temp.request_of(round1, r2)), 'response-not-available');
  perform pg_temp.expect_error(format('select public.respond_to_comments(%L, %L, %L)', sop, 'Thanks', pg_temp.request_of(round1, r3)), 'response-not-available');
  perform pg_temp.expect_error(format('select public.respond_to_comments(%L, %L, %L)', sop, repeat('x', 1001), pg_temp.request_of(round1, r1)), '');
  perform pg_temp.expect_error(format('select public.respond_to_comments(%L, %L, %L)', sop, '   ', pg_temp.request_of(round1, r1)), '');

  -- A reviewer can't reply.
  perform set_config('request.jwt.claim.sub', r3::text, true);
  perform pg_temp.expect_error(format('select public.respond_to_comments(%L, %L, %L)', sop, 'Me too', pg_temp.request_of(round1, r1)), '');

  -- The reviewer reads the reply.
  perform set_config('request.jwt.claim.sub', r1::text, true);
  assert (select count(*) from public.timeline_events e where e.sop_id = sop and e.type = 'response') = 2, 'r1 reads both replies';
end;
$$;

rollback;
