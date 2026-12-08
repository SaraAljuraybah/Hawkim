-- Undo 20261208120000_delete_unsent_access_request.sql: drops delete_unsent_access_request(). No row changes.
-- Redeploy the previous access-requests first (the new one calls this function; without it a failed team email
-- leaves the request stored again, as before, and logs the failed delete).

begin;

drop function if exists public.delete_unsent_access_request(uuid, text);

commit;
