-- Review requests expire on time, even if nobody opens the SOP (PBI 29, SCRUM-42).
--
-- Before: an unanswered request became 'expired' only when someone opened its SOP (expire_due_requests,
-- called by the browser) or acted on it (every review action calls withdraw_due -> expire_due first).
-- Nobody could act on it late, but its stored status stayed 'pending' until then.
--
-- Now:
--   1. expire_all_due_requests(): for every SOP with a pending request past its response deadline, it
--      takes the SOP row lock (as expire_due_requests and every review action do) and calls the existing
--      expire_due(sop). So the result is the same as today: in the SOP's open round of an SOP In Review,
--      each reviewer's latest pending request past its deadline becomes 'expired', dated at that deadline
--      (expired_at and the event's time), with one 'review-expired' timeline event for the main author
--      and the reviewer (their in-app notifications), and the round settles. The deadline itself is
--      unchanged: the end (23:59:59.999 Asia/Riyadh) of the second working day (Sunday to Thursday)
--      after the day the request was sent, saved on the request when it was sent.
--      No duplicates: expire_due only changes requests still 'pending', and the SOP row lock makes the
--      job and the browser take turns, so whichever comes second finds nothing to do. An SOP someone is
--      changing at that moment is skipped (skip locked): their action expires it, or the next run does.
--      Every organization: the job runs as the database owner, and each event takes its SOP's
--      organization (set_row_organization). Internal: no client can call it.
--   2. pg_cron (enabled if it isn't yet) runs it every 15 minutes, as the job
--      'hawkim-expire-review-requests'. So a status is at most 15 minutes late; the dates it saves are
--      the deadline's, as before.
--
-- expire_due, expire_due_requests and the browser are unchanged.
-- Undo: supabase/scripts/rollback_scheduled_review_expiry.sql

create extension if not exists pg_cron with schema pg_catalog;
grant usage on schema cron to postgres;

begin;

-- ---------- 1. Expire what is due, in every organization ----------
create function public.expire_all_due_requests()
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  due_sop uuid;
  before_count integer;
  after_count integer;
  expired integer := 0;
begin
  for due_sop in
    select distinct q.sop_id from public.review_requests q
    where q.status = 'pending' and q.response_due_at is not null and q.response_due_at <= now()
  loop
    -- The same lock as expire_due_requests and every review action.
    perform 1 from public.sops s where s.id = due_sop for update skip locked;
    if found then
      select count(*) into before_count from public.review_requests q
      where q.sop_id = due_sop and q.status = 'pending' and q.response_due_at <= now();
      perform public.expire_due(due_sop);
      select count(*) into after_count from public.review_requests q
      where q.sop_id = due_sop and q.status = 'pending' and q.response_due_at <= now();
      expired := expired + (before_count - after_count);
    end if;
  end loop;
  -- The number of requests it expired (shown in cron.job_run_details).
  return expired;
end;
$$;

revoke execute on function public.expire_all_due_requests() from public, anon, authenticated;

-- ---------- 2. Every 15 minutes ----------
-- Scheduling a job name that exists replaces it, so running this file again doesn't add a second job.
select cron.schedule('hawkim-expire-review-requests', '*/15 * * * *', 'select public.expire_all_due_requests()');

commit;
