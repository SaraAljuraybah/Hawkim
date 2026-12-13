-- Reply to one reviewer who left only comments while reviewing (PBI 33, SCRUM-46).
--
-- Before: respond_to_comments with p_request_id answered one reviewer only when their request had a
-- decision comment (comment_id). A reviewer who completed without one, but left comments while
-- reviewing (PBI 30), couldn't be answered on their own.
--
-- Now:
--   0. The live body of respond_to_comments is compared (whitespace aside) with the one this file was
--      written from (20261213120000's). If it differs, the migration stops before changing anything.
--   1. The reply to one reviewer is allowed when the author can read something that reviewer wrote on
--      that request: a decision comment, or, once the request is completed or returned, a comment written
--      while reviewing (the same test as can_read_reviewer_comment and the reply to everyone). A removed
--      reviewer still can't receive a reply. Everything else is unchanged: the main author or a co-author,
--      not once published, 1 to 1000 characters (trimmed), one 'response' event addressed to the reviewer
--      (their notification). The reply to everyone is unchanged.
--
-- No table change. No Edge Function to redeploy.
-- Undo: supabase/scripts/rollback_reply_to_reviewer_comments.sql

begin;

-- ---------- 0. The live function is the one this migration was written from ----------
do $$
declare
  live text;
begin
  select md5(btrim(regexp_replace(p.prosrc, '[[:space:]]+', ' ', 'g'))) into live
  from pg_catalog.pg_proc p where p.oid = 'public.respond_to_comments(uuid, text, uuid)'::regprocedure;
  if live is distinct from '8802b6c0f631988a5fb0c4da6aa021b7' then
    raise exception '20261213140000: the live public.respond_to_comments(uuid, text, uuid) differs from the body this migration was written from (md5 %); nothing was changed. Compare them by hand.', live;
  end if;
end;
$$;

-- ---------- 1. One reviewer: any comment of theirs the author can read ----------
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
    -- 20261213140000: a decision comment, or comments written while reviewing once the request is completed or returned.
    if request.comment_id is null and not (
      request.status in ('completed', 'returned')
      and exists (select 1 from public.sop_comments c where c.review_request_id = request.id and c.role = 'reviewer')
    ) then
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

-- CREATE OR REPLACE keeps the privileges; restated.
revoke execute on function public.respond_to_comments(uuid, text, uuid) from public, anon;
grant execute on function public.respond_to_comments(uuid, text, uuid) to authenticated;

notify pgrst, 'reload schema';

commit;
