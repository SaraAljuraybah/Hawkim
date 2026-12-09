-- Deleting a version or an SOP while a compliance check is running stops the check (PBI 5, Release 1).
--
-- Before: delete_sop_version refused to delete the version a check was running on, and delete_sop refused to
-- delete an SOP with a running check ('compliance_check_running' / 55006, 20261208150000 and 20261106120000).
-- delete_sop allowed only the main author.
--
-- Now:
--   0. The live bodies of delete_sop_version and delete_sop are compared (whitespace aside) with their latest
--      migrations, 20261208150000_no_new_version_while_checking.sql and
--      20261202120000_withdraw_review_requests_on_sop_delete.sql. If either differs, the migration stops before
--      changing anything.
--   1. stop_compliance_checks(sop, version): the running check of that version ends as failed ('failed': the
--      check_status type has no 'cancelled'), with its reason and the usual 'compliance-check-failed' timeline
--      event. Internal: no client can call it. The checker's result is then ignored (complete_compliance_check keeps
--      a check that is no longer running as it is, fail_compliance_check does nothing, and compliance_check_alive
--      answers false): those functions are unchanged.
--   2. delete_sop_version: deletes the version a check is running on, stopping the check (1.), instead of
--      refusing. Its other rules are unchanged, including "At least one version must remain": the website deletes
--      the last version through delete_sop (3.), with a justification.
--   3. delete_sop: no longer refuses while a check is running: the SOP's checks are deleted with it, so the
--      checker can't write a result afterwards (complete_compliance_check refuses a check that doesn't exist,
--      fail_compliance_check does nothing). Besides the main author, a co-author may delete the SOP when exactly
--      one version remains and they added it (deleting the last version from the SOP page). Its other rules (the
--      statuses, the department, the justification, withdrawing the reviews of an in-review SOP) are unchanged.
--
-- The delete-sop Edge Function is unchanged (no redeploy): it calls the same functions with the same arguments;
-- its 55006 -> 409 'check-running' answer is simply no longer used by them.
-- No table change, no row change. Undo: supabase/scripts/rollback_delete_while_checking.sql

begin;

-- ---------- 0. The live functions are the ones this migration was written from ----------
do $$
declare
  v_version text;
  v_sop text;
begin
  select md5(btrim(regexp_replace(p.prosrc, '[[:space:]]+', ' ', 'g'))) into v_version from pg_catalog.pg_proc p
  where p.oid = 'public.delete_sop_version(uuid, uuid, integer)'::regprocedure;
  select md5(btrim(regexp_replace(p.prosrc, '[[:space:]]+', ' ', 'g'))) into v_sop from pg_catalog.pg_proc p
  where p.oid = 'public.delete_sop(uuid, uuid, text)'::regprocedure;
  if v_version is distinct from 'd3b2bfead4874a741e61fdb0904bc084' then
    raise exception '20261209120000: the live delete_sop_version differs from 20261208150000_no_new_version_while_checking.sql (md5 %); nothing was changed. Compare them by hand.', v_version;
  end if;
  if v_sop is distinct from '638950fc23990175471fcd0fc813fe4d' then
    raise exception '20261209120000: the live delete_sop differs from 20261202120000_withdraw_review_requests_on_sop_delete.sql (md5 %); nothing was changed. Compare them by hand.', v_sop;
  end if;
end;
$$;

-- ---------- 1. Stop the running check of a version ----------
create function public.stop_compliance_checks(p_sop_id uuid, p_version integer)
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  chk public.compliance_checks;
  stopped integer := 0;
begin
  for chk in
    select * from public.compliance_checks c
    where c.sop_id = p_sop_id and c.sop_version = p_version and c.status = 'running'
    for update
  loop
    update public.compliance_checks
    set status = 'failed', completed_at = now(),
        error_message = 'The check was stopped because this version was deleted.'
    where id = chk.id;
    insert into public.timeline_events (sop_id, type, actor_id, version)
    values (chk.sop_id, 'compliance-check-failed', chk.triggered_by, chk.sop_version);
    stopped := stopped + 1;
  end loop;
  return stopped;
end;
$$;
revoke all on function public.stop_compliance_checks(uuid, integer) from public, anon, authenticated;

-- ---------- 2. delete_sop_version ----------
-- The body of 20261208150000_no_new_version_while_checking.sql with the refusal replaced.
CREATE OR REPLACE FUNCTION public.delete_sop_version(p_actor_id uuid, p_sop_id uuid, p_version integer)
 RETURNS text
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  actor uuid := p_actor_id;
  sop public.sops;
  target public.sop_versions;
begin
  select * into sop from public.sops s where s.id = p_sop_id
    and s.organization_id = coalesce((select p.organization_id from public.profiles p where p.id = p_actor_id), s.organization_id) for update;
  select * into target from public.sop_versions v where v.sop_id = p_sop_id and v.version = p_version and v.deleted_at is null;
  if sop.id is null or target.id is null then
    raise exception 'This version doesn''t exist' using errcode = 'no_data_found';
  end if;
  -- is_active_user() for the user the Edge Function verified, whose Auth account isn't deleted or banned.
  if actor is null
     or not exists (
       select 1 from public.profiles p
       join auth.users u on u.id = p.id
       where p.id = actor and p.deleted_at is null
         and u.deleted_at is null and (u.banned_until is null or u.banned_until <= now())
     )
     or not (sop.author_id = actor or (target.uploaded_by = actor and public.is_co_author(p_sop_id, actor))) then
    raise exception 'Only the main author or the person who uploaded this version can delete it' using errcode = 'insufficient_privilege';
  end if;
  if sop.status not in ('draft', 'returned', 'in-review') then
    raise exception 'A version can''t be deleted while the SOP is %', sop.status using errcode = 'check_violation';
  end if;
  -- Only an active review, or one a reviewer really took part in (see version_review_protected).
  if public.version_review_protected(p_sop_id, p_version) then
    raise exception 'Versions previously submitted or resubmitted for review cannot be deleted' using errcode = 'check_violation';
  end if;
  -- The website deletes the last version with the SOP (delete_sop, with a justification).
  if (select count(*) from public.sop_versions v where v.sop_id = p_sop_id and v.deleted_at is null) <= 1 then
    raise exception 'At least one version must remain' using errcode = 'check_violation';
  end if;

  -- 20261209120000: a check running on this version is stopped (marked failed). Checks start under this same SOP
  -- row lock, so none can start on it before this transaction ends.
  perform public.stop_compliance_checks(p_sop_id, p_version);

  update public.sop_versions set deleted_at = now(), deleted_by = actor where id = target.id;

  update public.sops
  set current_version = case
        when current_version = p_version then
          (select max(v.version) from public.sop_versions v where v.sop_id = p_sop_id and v.deleted_at is null)
        else current_version end,
      updated_at = now()
  where id = p_sop_id;

  insert into public.timeline_events (sop_id, type, actor_id, version)
  values (p_sop_id, 'version-deleted', actor, p_version);

  -- The file for the Edge Function to remove (none if the path is empty).
  return nullif(target.storage_path, '');
end;
$function$;

-- ---------- 3. delete_sop ----------
-- The body of 20261202120000_withdraw_review_requests_on_sop_delete.sql with the refusal removed and the co-author
-- case added.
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
  -- The same rules as assert_main_author, for the user the Edge Function verified (and not banned). 20261209120000:
  -- or a co-author, when exactly one version remains and they added it (deleting the last version from the SOP page).
  if p_actor_id is null or not exists (
    select 1 from public.profiles p
    join public.user_roles r on r.user_id = p.id and r.role = 'author'
    join auth.users u on u.id = p.id
    where p.id = p_actor_id and p.deleted_at is null
      and u.deleted_at is null and (u.banned_until is null or u.banned_until <= now())
  ) or not (
    sop.author_id = p_actor_id
    or (public.is_co_author(sop.id, p_actor_id)
        and (select count(*) from public.sop_versions v where v.sop_id = sop.id and v.deleted_at is null) = 1
        and exists (select 1 from public.sop_versions v
                    where v.sop_id = sop.id and v.deleted_at is null and v.uploaded_by = p_actor_id))
  ) then
    raise exception 'Only the active main Author, or the co-author who added its only version, can delete this SOP' using errcode = 'insufficient_privilege';
  end if;
  if not exists (select 1 from public.departments d where d.id = sop.department_id and d.removed_at is null) then
    raise exception 'The SOP department is unavailable' using errcode = 'check_violation';
  end if;
  if sop.status not in ('draft', 'in-review', 'returned', 'in-approval') then
    raise exception 'An SOP can''t be deleted once it is %', sop.status using errcode = 'check_violation';
  end if;
  -- 20261209120000: a running compliance check no longer blocks it. The check is deleted with the SOP below, so the
  -- checker can't write its result afterwards (complete_compliance_check refuses a check that doesn't exist). Checks
  -- start under this same row lock, so none can start before this transaction ends.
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

notify pgrst, 'reload schema';

commit;
