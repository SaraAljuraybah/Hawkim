-- Undo 20261212120000_scheduled_review_expiry.sql: the job 'hawkim-expire-review-requests' is unscheduled
-- and expire_all_due_requests() dropped. Requests go back to expiring only when someone opens the SOP or
-- acts on it, as before.
-- No row changes: requests the job expired stay expired, with their events.
-- pg_cron stays enabled (other jobs may use it). To remove it too, once cron.job is empty:
--   drop extension pg_cron;

begin;

select cron.unschedule(j.jobid) from cron.job j where j.jobname = 'hawkim-expire-review-requests';

drop function if exists public.expire_all_due_requests();

commit;
