-- What a reviewer can see, and comments while reviewing (PBI 30, SCRUM-43).
--
-- Before: anyone ever sent a version could read it (file, versions, compliance results, the round's
-- requests and events), whatever their request's status; only a reviewer from another department lost
-- the SOP after declining, being removed or expiring. A reviewer wrote one comment, with their decision.
--
-- Now:
--   0. The live bodies of reviewer_lost_access, can_view_version, decide_review and respond_to_comments are
--      compared (whitespace aside) with the ones this file was written from. If any differs, the migration
--      stops before changing anything.
--   1. reviewer_lost_access: a reviewer whose latest request on the SOP was declined, removed, expired or
--      withdrawn loses the SOP, whatever their department (it was other departments only). They are told
--      through my_closed_review_requests, as other departments are today.
--   2. can_view_version: a reviewer reads a version (its row and file, through can_read_sop_file and the
--      storage rule, its compliance results, the round, every request and event, other comments) only
--      with a request in that version's round that is accepted, completed or returned. So: while
--      accepted, and after they Complete or Return (the versions they reviewed). Authors, co-authors,
--      the published department and System admins are unchanged.
--   3. is_pending_reviewer: a PENDING reviewer sees what they need to decide: the SOP row (title, code,
--      department, author; can_view_sop is unchanged), their own request (deadlines), its round, and the
--      events addressed to them (the request's note). Not the file, the versions, the compliance results,
--      the other reviewers or the comments.
--   4. Comments while reviewing: add_review_comment, edit_review_comment and delete_review_comment. An
--      accepted reviewer adds comments on the whole SOP (1 to 1000 characters, trimmed), saved on the
--      version under review, and edits or deletes their own until they Complete or Return; then they are
--      locked (and when removed, declined or expired). can_read_reviewer_comment: a reviewer's comments
--      are read by their writer, and by the main author and co-authors only once the request was
--      completed or returned (also when the reviewer was removed after that). Other reviewers never.
--   5. decide_review: Complete also notifies the co-authors (as Return and Decline). Otherwise unchanged:
--      the decision's comment stays optional for Complete and required for Return.
--   6. respond_to_comments, the reply to everyone: only counts comments the author can read (it would
--      otherwise send the reply to a reviewer whose comments are still private). The reply to one
--      reviewer is unchanged.
--
-- No table change. No Edge Function to redeploy.
-- Undo: supabase/scripts/rollback_reviewer_access_and_comments.sql

begin;

-- ---------- 0. The live functions are the ones this migration was written from ----------
do $$
declare
  fn record;
  live text;
begin
  for fn in
    select * from (values
      ('public.reviewer_lost_access(uuid, uuid)', 'b00b7f667ef2b9ab6344669750f6b1a4'),
      ('public.can_view_version(uuid, integer)', 'c6ed64cc4331957acb6d76f56374f5f6'),
      ('public.decide_review(uuid, text, text)', '5fccd6923c83e5e6bb62245e823a3c67'),
      ('public.respond_to_comments(uuid, text, uuid)', '2b03c95494abae796d183dea2251fe05')
    ) as expected (signature, hash)
  loop
    select md5(btrim(regexp_replace(p.prosrc, '[[:space:]]+', ' ', 'g'))) into live
    from pg_catalog.pg_proc p where p.oid = fn.signature::regprocedure;
    if live is distinct from fn.hash then
      raise exception '20261213120000: the live % differs from the body this migration was written from (md5 %); nothing was changed. Compare them by hand.', fn.signature, live;
    end if;
  end loop;
end;
$$;

-- ---------- 1. Declined, removed, expired or withdrawn: no access, whatever the department ----------
CREATE OR REPLACE FUNCTION public.reviewer_lost_access(p_sop_id uuid, p_user_id uuid)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select exists (
    select 1
    from public.sops s
    join public.profiles p on p.id = p_user_id
    where s.id = p_sop_id
      and (
        select q.status from public.review_requests q
        where q.sop_id = s.id and q.reviewer_id = p.id
        order by q.seq desc limit 1
      ) in ('declined', 'removed', 'expired', 'withdrawn')
  );
$function$;

-- ---------- 2. A version (and its file) only while accepted, and after Complete or Return ----------
CREATE OR REPLACE FUNCTION public.can_view_version(p_sop_id uuid, p_version integer)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select exists (
    select 1
    from public.sops s
    join public.profiles p on p.id = (select auth.uid()) and p.deleted_at is null and p.organization_id = s.organization_id
    where s.id = p_sop_id and s.deleted_at is null
      and (
        s.author_id = p.id
        or public.is_co_author(s.id, p.id)
        or (s.status = 'published' and s.department_id = p.department_id)
        or (exists (
          select 1 from public.review_requests q
          join public.review_rounds r on r.id = q.round_id
          where q.sop_id = s.id and q.reviewer_id = p.id and r.version = p_version
            and q.status in ('accepted', 'completed', 'returned')
        ) and not public.reviewer_lost_access(s.id, p.id))
      )
  );
$function$;

-- ---------- 3. What a pending reviewer sees to decide ----------
-- The signed-in person has a pending request in the round of this version (and still has the SOP).
create function public.is_pending_reviewer(p_sop_id uuid, p_version integer)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1
    from public.sops s
    join public.profiles p on p.id = (select auth.uid()) and p.deleted_at is null and p.organization_id = s.organization_id
    join public.review_rounds r on r.sop_id = s.id and r.version = p_version
    join public.review_requests q on q.round_id = r.id and q.reviewer_id = p.id and q.status = 'pending'
    where s.id = p_sop_id and s.deleted_at is null
      and not public.reviewer_lost_access(s.id, p.id)
  );
$$;

revoke execute on function public.is_pending_reviewer(uuid, integer) from public, anon;
grant execute on function public.is_pending_reviewer(uuid, integer) to authenticated;

-- Their round.
drop policy "People can read the review rounds of the versions they may see" on public.review_rounds;
create policy "People can read the review rounds of the versions they may see"
on public.review_rounds for select to authenticated
using (public.can_view_version(sop_id, version) or public.is_pending_reviewer(sop_id, version));

-- Their own request only (its deadlines), not the other reviewers'.
drop policy "People can read the review requests of the versions they may se" on public.review_requests;
create policy "People can read the review requests of the versions they may se"
on public.review_requests for select to authenticated
using (exists (
  select 1 from public.review_rounds r
  where r.id = review_requests.round_id
    and (public.can_view_version(r.sop_id, r.version)
         or (review_requests.reviewer_id = (select auth.uid()) and public.is_pending_reviewer(r.sop_id, r.version)))
));

-- The events addressed to them (the request, with its note).
drop policy "People can read the timeline events they may see" on public.timeline_events;
create policy "People can read the timeline events they may see"
on public.timeline_events for select to authenticated
using (
  case when type in ('response', 'review-deadline-changed', 'review-expired', 'review-request-resent', 'review-duration-changed')
    then public.can_read_review_note(sop_id, recipient_ids)
    else public.can_view_version(sop_id, version)
      or ((select auth.uid()) = any (recipient_ids) and public.is_pending_reviewer(sop_id, version))
  end
);

-- ---------- 4. Comments while reviewing ----------
-- A reviewer's comment: its writer; the main author and co-authors once the request was completed or
-- returned (comments saved before review requests existed have none, and stay readable).
create function public.can_read_reviewer_comment(p_sop_id uuid, p_writer uuid, p_request_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1
    from public.sops s
    join public.profiles p on p.id = (select auth.uid()) and p.deleted_at is null and p.organization_id = s.organization_id
    where s.id = p_sop_id
      and (
        p.id = p_writer
        or ((s.author_id = p.id or public.is_co_author(s.id, p.id))
            and (p_request_id is null or exists (
              select 1 from public.review_requests q
              where q.id = p_request_id
                and (q.status in ('completed', 'returned') or q.status_before_removal in ('completed', 'returned'))
            )))
      )
  );
$$;

revoke execute on function public.can_read_reviewer_comment(uuid, uuid, uuid) from public, anon;
grant execute on function public.can_read_reviewer_comment(uuid, uuid, uuid) to authenticated;

drop policy "People can read the comments they may see" on public.sop_comments;
create policy "People can read the comments they may see"
on public.sop_comments for select to authenticated
using (
  case when role = 'reviewer'
    then public.can_read_reviewer_comment(sop_id, author_id, review_request_id)
    else public.can_view_version(sop_id, version)
  end
);

-- The reviewer's own comment, and its request, for editing or deleting. Refused once the review is decided.
create function public.own_review_comment(p_comment_id uuid)
returns public.sop_comments
language plpgsql
security definer
set search_path = ''
as $$
declare
  own public.sop_comments;
  request_status public.review_request_status;
begin
  select * into own from public.sop_comments c
  where c.id = p_comment_id and c.organization_id = public.current_organization_id()
    and c.role = 'reviewer' and c.author_id = (select auth.uid()) and c.review_request_id is not null;
  if own.id is null then
    raise exception 'This comment doesn''t exist' using errcode = 'no_data_found';
  end if;
  select q.status into request_status from public.review_requests q where q.id = own.review_request_id;
  if request_status in ('completed', 'returned') then
    raise exception 'Comments are locked once the review is completed or returned' using errcode = 'check_violation', hint = 'comment-locked';
  end if;
  return own;
end;
$$;

revoke execute on function public.own_review_comment(uuid) from public, anon, authenticated;

-- The reviewer of an accepted request adds a comment on the whole SOP, on the version under review.
create function public.add_review_comment(p_request_id uuid, p_text text)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  request public.review_requests;
  round_version integer;
  new_comment uuid;
begin
  -- The reviewer's latest request, in the open round of the current version (locks the SOP).
  request := public.open_request(p_request_id);
  if request.status <> 'accepted' then
    raise exception 'Accept the review before adding comments' using errcode = 'check_violation';
  end if;
  if p_text is null or length(btrim(p_text)) not between 1 and 1000 then
    raise exception 'A comment of up to 1000 characters is required' using errcode = 'check_violation';
  end if;
  select r.version into round_version from public.review_rounds r where r.id = request.round_id;
  insert into public.sop_comments (sop_id, version, author_id, role, text, review_round_id, review_request_id)
  values (request.sop_id, round_version, request.reviewer_id, 'reviewer', btrim(p_text), request.round_id, request.id)
  returning id into new_comment;
  return new_comment;
end;
$$;

-- Its writer changes the text, while their request is still accepted.
create function public.edit_review_comment(p_comment_id uuid, p_text text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  own public.sop_comments := public.own_review_comment(p_comment_id);
  request public.review_requests;
begin
  request := public.open_request(own.review_request_id);
  if request.status <> 'accepted' then
    raise exception 'Comments are locked once the review is completed or returned' using errcode = 'check_violation', hint = 'comment-locked';
  end if;
  if p_text is null or length(btrim(p_text)) not between 1 and 1000 then
    raise exception 'A comment of up to 1000 characters is required' using errcode = 'check_violation';
  end if;
  update public.sop_comments set text = btrim(p_text) where id = own.id;
end;
$$;

-- Its writer deletes it, while their request is still accepted.
create function public.delete_review_comment(p_comment_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  own public.sop_comments := public.own_review_comment(p_comment_id);
  request public.review_requests;
begin
  request := public.open_request(own.review_request_id);
  if request.status <> 'accepted' then
    raise exception 'Comments are locked once the review is completed or returned' using errcode = 'check_violation', hint = 'comment-locked';
  end if;
  -- The decision's comment is only written with the decision, so nothing else points at this one.
  delete from public.sop_comments where id = own.id;
end;
$$;

revoke execute on function public.add_review_comment(uuid, text) from public, anon;
revoke execute on function public.edit_review_comment(uuid, text) from public, anon;
revoke execute on function public.delete_review_comment(uuid) from public, anon;
grant execute on function public.add_review_comment(uuid, text) to authenticated;
grant execute on function public.edit_review_comment(uuid, text) to authenticated;
grant execute on function public.delete_review_comment(uuid) to authenticated;

-- ---------- 5. decide_review: Complete also notifies the co-authors ----------
-- The live body with only the 'review-completed' recipients changed.
CREATE OR REPLACE FUNCTION public.decide_review(p_request_id uuid, p_decision text, p_text text)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  request public.review_requests;
  sop public.sops;
  round_version integer;
  trimmed text := btrim(coalesce(p_text, ''));
  new_comment uuid;
  decided timestamptz := now();
begin
  request := public.open_request(p_request_id);
  if request.status <> 'accepted' then
    raise exception 'Accept the review before deciding' using errcode = 'check_violation';
  end if;
  if p_decision is null or p_decision not in ('completed', 'returned') then
    raise exception 'Choose a final review decision' using errcode = 'check_violation';
  end if;
  if length(trimmed) > 1000 or (p_decision = 'returned' and trimmed = '') then
    raise exception 'Returning to the author requires comments; comments must be at most 1000 characters' using errcode = 'check_violation';
  end if;
  select * into sop from public.sops s where s.id = request.sop_id;
  select r.version into round_version from public.review_rounds r where r.id = request.round_id;

  if trimmed <> '' then
    insert into public.sop_comments (sop_id, version, author_id, role, text, review_round_id, review_request_id, created_at)
    values (sop.id, round_version, request.reviewer_id, 'reviewer', trimmed, request.round_id, p_request_id, decided)
    returning id into new_comment;
  end if;

  if p_decision = 'returned' then
    update public.review_requests set status = 'returned', decided_at = decided, comment_id = new_comment where id = p_request_id;
    insert into public.timeline_events (sop_id, type, actor_id, version, recipient_ids, comment_id, review_round_id, review_request_id, created_at)
    values (sop.id, 'review-changes-requested', request.reviewer_id, round_version,
            array[sop.author_id] || array(select c.user_id from public.sop_co_authors c where c.sop_id = sop.id order by c.added_at),
            new_comment, request.round_id, p_request_id, decided);
  else
    update public.review_requests set status = 'completed', decided_at = decided, comment_id = new_comment where id = p_request_id;
    -- 20261213120000: the co-authors too.
    insert into public.timeline_events (sop_id, type, actor_id, version, recipient_ids, comment_id, review_round_id, review_request_id, created_at)
    values (sop.id, 'review-completed', request.reviewer_id, round_version,
            array[sop.author_id] || array(select c.user_id from public.sop_co_authors c where c.sop_id = sop.id order by c.added_at),
            new_comment, request.round_id, p_request_id, decided);
  end if;
  perform public.settle_review_round(request.round_id);
end;
$function$;

-- ---------- 6. respond_to_comments: only the comments the author can read ----------
-- The live body with the reply to everyone counting only comments that aren't a reviewer's private ones.
CREATE OR REPLACE FUNCTION public.respond_to_comments(p_sop_id uuid, p_text text, p_request_id uuid DEFAULT NULL::uuid)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  actor uuid := (select auth.uid());
  sop public.sops;
  latest_comment timestamptz;
  round_start timestamptz;
  recipients uuid[];
  request public.review_requests;
  round_version integer;
begin
  select * into sop from public.sops s where s.id = p_sop_id and s.organization_id = public.current_organization_id() for update;
  if sop.id is null or not public.is_active_user() or not (sop.author_id = actor or public.is_co_author(p_sop_id, actor)) then
    raise exception 'Only the author or a co-author can respond' using errcode = 'insufficient_privilege';
  end if;
  if sop.status = 'published' then
    raise exception 'Can''t respond once the SOP is published' using errcode = 'check_violation';
  end if;
  if p_text is null or length(btrim(p_text)) not between 1 and 1000 then
    raise exception 'A response of up to 1000 characters is required' using errcode = 'check_violation';
  end if;
  if p_request_id is not null then
    select * into request from public.review_requests q where q.id = p_request_id and q.organization_id = public.current_organization_id();
    if request.id is null or request.sop_id <> p_sop_id then
      raise exception 'This review request isn''t part of this SOP' using errcode = 'check_violation', hint = 'response-not-available';
    end if;
    if request.status = 'removed' then
      raise exception 'This reviewer was removed from the review, so they can''t receive a response' using errcode = 'check_violation', hint = 'response-not-available';
    end if;
    if request.comment_id is null then
      raise exception 'This reviewer left no comments to respond to' using errcode = 'check_violation', hint = 'response-not-available';
    end if;
    select r.version into round_version from public.review_rounds r where r.id = request.round_id;
    insert into public.timeline_events (sop_id, type, actor_id, version, recipient_ids, note, review_round_id, review_request_id)
    values (p_sop_id, 'response', actor, round_version, array[request.reviewer_id], btrim(p_text), request.round_id, request.id);
    update public.sops set updated_at = now() where id = p_sop_id;
    return;
  end if;

  -- 20261213120000: a reviewer's comments count once their request was completed or returned.
  select max(c.created_at) into latest_comment from public.sop_comments c
  where c.sop_id = p_sop_id
    and (c.role <> 'reviewer' or c.review_request_id is null or exists (
      select 1 from public.review_requests q where q.id = c.review_request_id
        and (q.status in ('completed', 'returned') or q.status_before_removal in ('completed', 'returned'))));
  select max(e.created_at) into round_start
  from public.timeline_events e
  where e.sop_id = p_sop_id and e.type in ('submitted', 'resubmitted') and e.created_at <= latest_comment;
  recipients := array(
    select distinct c.author_id from public.sop_comments c
    where c.sop_id = p_sop_id and (round_start is null or c.created_at >= round_start)
      and (c.role <> 'reviewer' or c.review_request_id is null or exists (
        select 1 from public.review_requests q where q.id = c.review_request_id
          and (q.status in ('completed', 'returned') or q.status_before_removal in ('completed', 'returned'))))
  );
  if latest_comment is null or cardinality(recipients) = 0 then
    raise exception 'There are no comments to respond to' using errcode = 'check_violation';
  end if;
  insert into public.timeline_events (sop_id, type, actor_id, version, recipient_ids, note)
  values (p_sop_id, 'response', actor, sop.current_version, recipients, btrim(p_text));
  update public.sops set updated_at = now() where id = p_sop_id;
end;
$function$;

notify pgrst, 'reload schema';

commit;
