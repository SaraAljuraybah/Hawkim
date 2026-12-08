-- Request Hawkim: a request whose team email failed is deleted, so it can be sent again.
--
-- Before: submit_access_request stores the request, then the access-requests Edge Function emails the team
-- (REQUESTS_TO). When that email failed the function answered 502 email_failed ("not sent"), but the row stayed,
-- so sending again was refused with organization_taken / email_taken.
--
-- Now the function calls delete_unsent_access_request(id, token hash) when the team email fails. It deletes
-- only that request, only while it is still pending and no organization was created from it, and only with the
-- review token's hash given when it was stored. It returns whether a row was deleted. SECURITY DEFINER, empty
-- search_path, owner postgres, service_role only. A failed confirmation email to the requester deletes nothing.
-- No table, index or existing row changes. Redeploy access-requests (verify_jwt false) after applying this.
-- Undo: supabase/scripts/rollback_delete_unsent_access_request.sql

begin;

create function public.delete_unsent_access_request(p_id uuid, p_token_hash text) returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  deleted uuid;
begin
  delete from public.access_requests r
  where r.id = p_id
    and r.review_token_hash = p_token_hash
    and r.status = 'pending'
    and not exists (select 1 from public.organizations o where o.access_request_id = r.id)
  returning r.id into deleted;
  return deleted is not null;
end;
$$;

alter function public.delete_unsent_access_request(uuid, text) owner to postgres;
revoke all on function public.delete_unsent_access_request(uuid, text) from public, anon, authenticated;
grant execute on function public.delete_unsent_access_request(uuid, text) to service_role;

commit;
