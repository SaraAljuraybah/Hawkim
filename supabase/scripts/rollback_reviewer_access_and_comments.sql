-- Undo 20261213120000_reviewer_access_and_comments.sql: reviewer_lost_access, can_view_version, decide_review
-- and respond_to_comments as they were live before it (grants unchanged), the read rules of review_rounds,
-- review_requests, timeline_events and sop_comments as before, and the new functions dropped.
-- No row changes. Comments reviewers added while reviewing stay. With the old read rule, the main author and
-- co-authors can then read those of reviews not yet completed or returned. To remove those first, run:
--   delete from public.sop_comments c using public.review_requests q
--   where c.review_request_id = q.id and c.role = 'reviewer' and q.status = 'accepted'
--     and c.id is distinct from q.comment_id;

begin;

-- ---------- Read rules ----------
drop policy "People can read the review rounds of the versions they may see" on public.review_rounds;
create policy "People can read the review rounds of the versions they may see"
on public.review_rounds for select to authenticated
using (public.can_view_version(sop_id, version));

drop policy "People can read the review requests of the versions they may se" on public.review_requests;
create policy "People can read the review requests of the versions they may se"
on public.review_requests for select to authenticated
using (exists (
  select 1 from public.review_rounds r
  where r.id = review_requests.round_id and public.can_view_version(r.sop_id, r.version)
));

drop policy "People can read the timeline events they may see" on public.timeline_events;
create policy "People can read the timeline events they may see"
on public.timeline_events for select to authenticated
using (
  case when type in ('response', 'review-deadline-changed', 'review-expired', 'review-request-resent', 'review-duration-changed')
    then public.can_read_review_note(sop_id, recipient_ids)
    else public.can_view_version(sop_id, version)
  end
);

drop policy "People can read the comments they may see" on public.sop_comments;
create policy "People can read the comments they may see"
on public.sop_comments for select to authenticated
using (
  case when role = 'reviewer'
    then public.can_read_review_note(sop_id, array[author_id])
    else public.can_view_version(sop_id, version)
  end
);

-- ---------- New functions ----------
drop function public.add_review_comment(uuid, text);
drop function public.edit_review_comment(uuid, text);
drop function public.delete_review_comment(uuid);
drop function public.own_review_comment(uuid);
drop function public.can_read_reviewer_comment(uuid, uuid, uuid);
drop function public.is_pending_reviewer(uuid, integer);

-- ---------- Functions as before ----------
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
      and p.department_id is distinct from s.department_id
      and (
        select q.status from public.review_requests q
        where q.sop_id = s.id and q.reviewer_id = p.id
        order by q.seq desc limit 1
      ) in ('declined', 'removed', 'expired')
  );
$function$;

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
        ) and not public.reviewer_lost_access(s.id, p.id))
      )
  );
$function$;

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
    insert into public.timeline_events (sop_id, type, actor_id, version, recipient_ids, comment_id, review_round_id, review_request_id, created_at)
    values (sop.id, 'review-completed', request.reviewer_id, round_version, array[sop.author_id],
            new_comment, request.round_id, p_request_id, decided);
  end if;
  perform public.settle_review_round(request.round_id);
end;
$function$;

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

  select max(c.created_at) into latest_comment from public.sop_comments c where c.sop_id = p_sop_id;
  select max(e.created_at) into round_start
  from public.timeline_events e
  where e.sop_id = p_sop_id and e.type in ('submitted', 'resubmitted') and e.created_at <= latest_comment;
  recipients := array(
    select distinct c.author_id from public.sop_comments c
    where c.sop_id = p_sop_id and (round_start is null or c.created_at >= round_start)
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
