-- Undoes supabase/migrations/20261213130000_review_extension_requests.sql (PBI 31 / PBI 32).
-- Every extension request (open, accepted, rejected or cancelled) is deleted with the table. Deadlines
-- already moved by an accepted request stay as they are, with their 'review-deadline-changed' events.
-- No existing function or rule was changed by the migration, so nothing else is restored.
begin;

drop trigger if exists sops_cancel_extensions on public.sops;
drop trigger if exists review_rounds_cancel_extensions on public.review_rounds;
drop trigger if exists review_requests_cancel_extensions on public.review_requests;

drop function if exists public.cancel_extensions_of_sop();
drop function if exists public.cancel_extensions_of_round();
drop function if exists public.cancel_extensions_of_request();
drop function if exists public.reject_review_extension(uuid, text);
drop function if exists public.accept_review_extension(uuid);
drop function if exists public.open_extension_request(uuid);
drop function if exists public.request_review_extension(uuid, date, text);

drop table if exists public.review_extension_requests;

drop function if exists public.hawkim_working_days_between(date, date);

notify pgrst, 'reload schema';

commit;
