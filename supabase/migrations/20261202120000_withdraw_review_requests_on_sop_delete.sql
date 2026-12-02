-- Deleting an SOP that is in review withdraws its review requests first (PBI 5, Delete an SOP).
--
-- Before: the main author could already delete an in-review SOP, but its review requests were deleted
-- with it. The reviewer's request disappeared and nobody told them why.
--
-- Now:
--   1. withdrawn_review_requests: what a reviewer keeps of a request withdrawn because its SOP was
--      deleted: the SOP's code, title and version, the request's status before (pending or accepted),
--      and the author's justification. It survives the SOP (no link to sops or review_requests).
--      RLS is on with no policies: only the functions below read or write it.
--   2. delete_sop: the same rules, signature and grants as 20261116180000_scope_sops.sql. For an
--      in-review SOP, every pending or accepted request is saved in withdrawn_review_requests, with the
--      justification, before the rows are deleted as before (so the reviewer can no longer open or act
--      on it). Draft, returned and in-approval SOPs are deleted as before; approved and published ones
--      are still refused. A running compliance check still blocks it.
--   3. my_closed_review_requests: also returns the caller's withdrawn requests (status 'withdrawn', the
--      justification as the reason), with a new sop_deleted column, for the notifications bell. Its
--      other rows are unchanged (sop_deleted false). The old website ignores the new column and rows.
--
-- The delete-sop Edge Function is unchanged: its log stays the record of the deletion.
-- Undo: supabase/scripts/rollback_withdraw_review_requests_on_sop_delete.sql

begin;

-- ---------- 1. The withdrawn requests ----------

create table public.withdrawn_review_requests (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations (id) on delete cascade,
  -- The deleted request's id (the notification's id); the request itself no longer exists.
  request_id uuid not null unique,
  reviewer_id uuid not null references public.profiles (id) on delete cascade,
  sop_code text not null,
  sop_title text not null,
  version integer not null,
  status_before public.review_request_status not null check (status_before in ('pending', 'accepted')),
  justification text not null check (char_length(justification) between 1 and 1000),
  withdrawn_by uuid references public.profiles (id) on delete set null,
  withdrawn_at timestamptz not null default now()
);

comment on table public.withdrawn_review_requests is
  'Review requests withdrawn because the main author deleted their in-review SOP, with the justification. Read only through my_closed_review_requests.';

create index withdrawn_review_requests_reviewer on public.withdrawn_review_requests (reviewer_id);

alter table public.withdrawn_review_requests enable row level security;
revoke all on table public.withdrawn_review_requests from public, anon, authenticated;

-- ---------- 2. delete_sop ----------

CREATE OR REPLACE FUNCTION public.delete_sop(p_actor_id uuid, p_sop_id uuid, p_reason text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  sop public.sops;
  paths text[];
begin
  select * into sop from public.sops s where s.id = p_sop_id
    and s.organization_id = coalesce((select p.organization_id from public.profiles p where p.id = p_actor_id), s.organization_id) for update;
  if sop.id is null then
    raise exception 'SOP not found' using errcode = 'no_data_found';
  end if;
  -- The same rules as assert_main_author, for the user the Edge Function verified (and not banned).
  if p_actor_id is null or sop.author_id <> p_actor_id or not exists (
    select 1 from public.profiles p
    join public.user_roles r on r.user_id = p.id and r.role = 'author'
    join auth.users u on u.id = p.id
    where p.id = p_actor_id and p.deleted_at is null
      and u.deleted_at is null and (u.banned_until is null or u.banned_until <= now())
  ) then
    raise exception 'Only the active main Author can delete this SOP' using errcode = 'insufficient_privilege';
  end if;
  if not exists (select 1 from public.departments d where d.id = sop.department_id and d.removed_at is null) then
    raise exception 'The SOP department is unavailable' using errcode = 'check_violation';
  end if;
  if sop.status not in ('draft', 'in-review', 'returned', 'in-approval') then
    raise exception 'An SOP can''t be deleted once it is %', sop.status using errcode = 'check_violation';
  end if;
  -- A running check would write its results to rows that no longer exist. Checks start under
  -- this same row lock, so none can start before this transaction ends. A check left behind
  -- (a sample check after 5 minutes, a service check after 30, as in start_compliance_check)
  -- isn't running any more and is deleted with the SOP.
  if exists (
    select 1 from public.compliance_checks c
    where c.sop_id = sop.id and c.status = 'running'
      and ((c.engine = 'sample' and c.started_at >= now() - interval '5 minutes')
        or (c.engine <> 'sample' and c.started_at >= now() - interval '30 minutes'))
  ) then
    raise exception 'This SOP can''t be deleted while a compliance check is running. Try again when it finishes.'
      using errcode = 'object_in_use';
  end if;
  if p_reason is null or length(btrim(p_reason)) not between 1 and 1000 then
    raise exception 'A justification of up to 1000 characters is required to delete an SOP'
      using errcode = 'invalid_parameter_value';
  end if;

  -- In review: withdraw every active request first. The reviewer keeps the withdrawal and the
  -- justification (my_closed_review_requests); the request itself is deleted below.
  if sop.status = 'in-review' then
    insert into public.withdrawn_review_requests
      (organization_id, request_id, reviewer_id, sop_code, sop_title, version, status_before, justification, withdrawn_by)
    select sop.organization_id, q.id, q.reviewer_id, sop.code, sop.title, r.version, q.status, btrim(p_reason), p_actor_id
    from public.review_requests q
    join public.review_rounds r on r.id = q.round_id
    where q.sop_id = sop.id and q.status in ('pending', 'accepted');
  end if;

  select coalesce(array_agg(v.storage_path order by v.version), '{}') into paths
  from public.sop_versions v
  where v.sop_id = sop.id and v.storage_path is not null and v.storage_path <> '';

  -- Children first, in the order of supabase/scripts/reset_test_sops.sql, for this SOP only.
  delete from public.timeline_events where sop_id = sop.id;
  -- Requests and comments point at each other: unlink the requests from their comments first.
  update public.review_requests set comment_id = null where sop_id = sop.id and comment_id is not null;
  delete from public.sop_comments where sop_id = sop.id;
  delete from public.review_requests where sop_id = sop.id;
  delete from public.review_rounds where sop_id = sop.id;
  delete from public.compliance_findings f using public.compliance_checks c
    where f.check_id = c.id and c.sop_id = sop.id;
  delete from public.compliance_checks where sop_id = sop.id;
  delete from public.sop_co_authors where sop_id = sop.id;
  -- sops.current_version -> sop_versions is checked at commit, so the versions can go first.
  delete from public.sop_versions where sop_id = sop.id;
  delete from public.sops where id = sop.id;

  return jsonb_build_object('code', sop.code, 'title', sop.title, 'paths', to_jsonb(paths));
end;
$function$;

-- Unchanged grants: only the Edge Function (service_role).
revoke execute on function public.delete_sop(uuid, uuid, text) from public, anon, authenticated;
grant execute on function public.delete_sop(uuid, uuid, text) to service_role;

-- ---------- 3. my_closed_review_requests ----------

-- The return type gains sop_deleted, so the function is dropped and created again.
drop function public.my_closed_review_requests();

-- The signed-in person's own closed requests on SOPs they can no longer read (title, version, status,
-- reason, nothing else about the SOP), and their requests withdrawn because the SOP was deleted (the
-- author's justification as the reason). For their notifications.
create function public.my_closed_review_requests()
returns table (request_id uuid, sop_title text, version integer, status public.review_request_status, reason text, closed_at timestamptz, sop_deleted boolean)
language sql
stable
security definer
set search_path = ''
as $$
  select q.id, s.title, r.version, q.status, coalesce(q.removal_reason, q.decline_reason), coalesce(q.removed_at, q.expired_at, q.decided_at), false
  from public.review_requests q
  join public.sops s on s.id = q.sop_id
  join public.review_rounds r on r.id = q.round_id
  where q.reviewer_id = (select auth.uid())
    and public.is_active_user()
    and public.reviewer_lost_access(q.sop_id, q.reviewer_id)
    and q.seq = (select max(l.seq) from public.review_requests l where l.sop_id = q.sop_id and l.reviewer_id = q.reviewer_id)
  union all
  select w.request_id, w.sop_title, w.version, 'withdrawn'::public.review_request_status, w.justification, w.withdrawn_at, true
  from public.withdrawn_review_requests w
  where w.reviewer_id = (select auth.uid())
    and public.is_active_user()
    and w.organization_id = public.current_organization_id();
$$;

revoke execute on function public.my_closed_review_requests() from public, anon;
grant execute on function public.my_closed_review_requests() to authenticated;

commit;
