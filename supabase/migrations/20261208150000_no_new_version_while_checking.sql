-- No new SOP version while a compliance check is running (Release 1).
--
-- Before: upload_sop_version didn't look at compliance_checks, so the author could upload a new version (or revision)
-- while a check of the current one was running, and delete_sop_version could delete the version being checked.
--
-- Now:
--   0. The live bodies of upload_sop_version and delete_sop_version are compared (whitespace aside) with their latest
--      migrations, 20261102120100_review_request_expired.sql and 20261119120000_delete_version_without_engaged_review.sql.
--      If either differs, the migration stops before changing anything.
--   1. close_stale_compliance_checks(sop): a lost or stuck check of the SOP ends as failed, with the rules, messages
--      and 'compliance-check-failed' timeline event already used by close_lost_compliance_checks (20261125120000:
--      checker connection lost for 2 minutes; never claimed while no checker is online for 2 minutes) and
--      start_compliance_check (a sample check after 5 minutes, a checker's check after 30). Its own function, as
--      close_lost_compliance_checks answers only for the signed-in user's organization and delete_sop_version is called
--      by the delete-sop Edge Function (service role). sop_check_running(sop, version): after that, whether a check of
--      the SOP (of that version, when given) is still running. Internal: no client can call them.
--   2. upload_sop_version refuses while a check of the SOP is running: 'compliance_check_running' (55006), after its
--      permission and state checks. It locks the SOP row first, as start_compliance_check does, so an upload and a
--      check starting at the same moment can't both pass.
--   3. delete_sop_version refuses to delete the version a check is running on: 'compliance_check_running' (55006, as
--      delete_sop), after its permission and state checks. The delete-sop Edge Function already answers 55006 with
--      409 'check-running': no redeploy.
--   start_compliance_check is unchanged: it locks the SOP row too, so it waits for an upload being saved and then
--   checks the new version; while the file itself is still being sent (before upload_sop_version runs) a check can
--   start, and the upload is then refused by 2.
--
-- No table change, no row change. Undo: supabase/scripts/rollback_no_new_version_while_checking.sql

begin;

-- ---------- 0. The live functions are the ones this migration was written from ----------
do $$
declare
  v_upload text;
  v_delete text;
begin
  select md5(btrim(regexp_replace(p.prosrc, '[[:space:]]+', ' ', 'g'))) into v_upload from pg_catalog.pg_proc p
  where p.oid = 'public.upload_sop_version(uuid, text, text)'::regprocedure;
  select md5(btrim(regexp_replace(p.prosrc, '[[:space:]]+', ' ', 'g'))) into v_delete from pg_catalog.pg_proc p
  where p.oid = 'public.delete_sop_version(uuid, uuid, integer)'::regprocedure;
  if v_upload is distinct from '7da9e77d26f3b7ad0d77914e1b74f99e' then
    raise exception '20261208150000: the live upload_sop_version differs from 20261102120100_review_request_expired.sql (md5 %); nothing was changed. Compare them by hand.', v_upload;
  end if;
  if v_delete is distinct from '0a19fa3e85724246bd7c4c0bcaa646ee' then
    raise exception '20261208150000: the live delete_sop_version differs from 20261119120000_delete_version_without_engaged_review.sql (md5 %); nothing was changed. Compare them by hand.', v_delete;
  end if;
end;
$$;

-- ---------- 1. Stale checks, and whether a check is running ----------
create function public.close_stale_compliance_checks(p_sop_id uuid)
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  chk public.compliance_checks;
  closed integer := 0;
  checker_online boolean := exists (
    select 1 from public.compliance_service_status s where s.last_seen > now() - interval '2 minutes');
  message text;
begin
  for chk in
    select * from public.compliance_checks c
    where c.sop_id = p_sop_id and c.status = 'running'
    for update
  loop
    message := null;
    if chk.engine = 'sample' then
      -- start_compliance_check: its tab was closed.
      if chk.started_at < now() - interval '5 minutes' then
        message := 'The sample check stopped without a result because its page was closed. Run the check again.';
      end if;
    -- close_lost_compliance_checks: the checker lost its connection, or went offline before taking the check.
    elsif chk.metadata ? 'worker_seen'
       and (chk.metadata->>'worker_seen')::timestamptz < now() - interval '2 minutes' then
      message := 'The compliance checker lost its connection while checking this SOP, so the check was stopped. '
              || 'Make sure the computer running the checker is connected to the internet, then run the check again.';
    elsif not (coalesce(chk.metadata, '{}'::jsonb) ? 'claimed_at') and not checker_online
          and chk.started_at < now() - interval '2 minutes' then
      message := 'The compliance checker went offline before it could start this check, so the check was stopped. '
              || 'Make sure the checker is running and connected to the internet, then run the check again.';
    -- start_compliance_check: an older checker that doesn't report worker_seen.
    elsif chk.started_at < now() - interval '30 minutes' then
      message := 'The compliance checker didn''t finish this check within 30 minutes, so it was stopped. '
              || 'Make sure the checker is running, then run the check again. If it happens again, '
              || 'contact your administrator.';
    end if;
    if message is not null then
      update public.compliance_checks
      set status = 'failed', completed_at = now(), error_message = message
      where id = chk.id;
      insert into public.timeline_events (sop_id, type, actor_id, version)
      values (chk.sop_id, 'compliance-check-failed', chk.triggered_by, chk.sop_version);
      closed := closed + 1;
    end if;
  end loop;
  return closed;
end;
$$;
revoke all on function public.close_stale_compliance_checks(uuid) from public, anon, authenticated;

create function public.sop_check_running(p_sop_id uuid, p_version integer)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform public.close_stale_compliance_checks(p_sop_id);
  return exists (
    select 1 from public.compliance_checks c
    where c.sop_id = p_sop_id and c.status = 'running' and (p_version is null or c.sop_version = p_version));
end;
$$;
revoke all on function public.sop_check_running(uuid, integer) from public, anon, authenticated;

-- ---------- 2. upload_sop_version ----------
-- The body of 20261102120100_review_request_expired.sql with the check added.
create or replace function public.upload_sop_version(p_sop_id uuid, p_storage_path text, p_file_name text)
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  actor uuid := (select auth.uid());
  sop public.sops;
  cur_round public.review_rounds;
  upload record;
  next_version integer;
begin
  -- Lock the SOP so two uploads at once can't get the same number.
  select * into sop from public.sops s where s.id = p_sop_id for update;
  if not found or not public.has_role('author')
     or (sop.author_id <> actor and not public.is_co_author(p_sop_id, actor)) then
    raise exception 'Only the author or a co-author can upload a version' using errcode = 'insufficient_privilege';
  end if;
  if sop.status not in ('draft', 'returned', 'in-review') then
    raise exception 'A version can''t be uploaded while the SOP is %', sop.status using errcode = 'check_violation';
  end if;
  if sop.status = 'in-review' then
    perform public.withdraw_due(p_sop_id);
    cur_round := public.latest_round(p_sop_id);
    if cur_round.id is null or (cur_round.status = 'open' and exists (
      select 1 from public.latest_requests(cur_round.id) q where q.status not in ('declined', 'withdrawn', 'expired', 'removed')
    )) then
      raise exception 'A new version can be uploaded once every reviewer has finished the current one' using errcode = 'check_violation';
    end if;
  end if;
  -- 20261208150000: not while a compliance check of the SOP is running (a lost or stuck check is closed as failed
  -- first, so it never blocks the SOP). The SOP row is locked above, as start_compliance_check locks it, so an upload
  -- and a check starting at the same moment can't both pass.
  if public.sop_check_running(p_sop_id, null) then
    raise exception 'compliance_check_running' using errcode = '55006';
  end if;

  select * into upload from public.check_sop_file(p_storage_path, p_file_name);
  select max(v.version) + 1 into next_version from public.sop_versions v where v.sop_id = p_sop_id;

  insert into public.sop_versions (sop_id, version, file_name, file_type, storage_path, file_size, uploaded_by)
  values (p_sop_id, next_version, btrim(p_file_name), upload.file_type, p_storage_path, upload.file_size, actor);

  update public.sops set current_version = next_version, updated_at = now() where id = p_sop_id;

  insert into public.timeline_events (sop_id, type, actor_id, version)
  values (p_sop_id, 'version-uploaded', actor, next_version);

  return next_version;
end;
$$;

-- ---------- 3. delete_sop_version ----------
-- The body of 20261119120000_delete_version_without_engaged_review.sql with the check added.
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
  -- 20261208150000: not the version a compliance check is running on (a lost or stuck check is closed as failed first).
  -- 55006, as delete_sop: the delete-sop Edge Function answers 409 'check-running'.
  if public.sop_check_running(p_sop_id, p_version) then
    raise exception 'compliance_check_running' using errcode = '55006';
  end if;
  -- Only an active review, or one a reviewer really took part in (see version_review_protected).
  if public.version_review_protected(p_sop_id, p_version) then
    raise exception 'Versions previously submitted or resubmitted for review cannot be deleted' using errcode = 'check_violation';
  end if;
  if (select count(*) from public.sop_versions v where v.sop_id = p_sop_id and v.deleted_at is null) <= 1 then
    raise exception 'At least one version must remain' using errcode = 'check_violation';
  end if;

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

notify pgrst, 'reload schema';

commit;
