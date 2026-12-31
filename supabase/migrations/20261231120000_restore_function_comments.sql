-- Puts back the comments missing from 8 live function bodies (no change in behaviour).
--
-- 20261125120000 .. 20261213140000 were applied to the live database by hand, from copies of the files in which some
-- `--` comments inside these 8 function bodies were left out (and one in upload_sop_version was shortened). With the
-- comments removed, every live body is the same as the repo's, so the functions already behave exactly as the files
-- say. Only the body md5 differs, which would make any later migration that checks these bodies stop.
--
-- Now:
--   0. Each live body is compared (whitespace aside) with the two bodies it may have: the one found live on
--      2026-12-31 (comments left out) or the repo's (already restored). If any function is missing or has another
--      body, the migration stops before changing anything.
--   1. The 8 functions are re-created with the exact definitions of the files that last define them (create or
--      replace). Same arguments, return types, language, security definer and search_path, so owners, grants,
--      comments and the triggers that call guard_sop_title are kept. Running it again changes nothing.
--
-- No table change. No Edge Function to redeploy. Nothing in the API changes.

begin;

-- ---------- 0. The live functions are the ones this migration was written for ----------
do $guard$
declare
  item record;
  live text;
begin
  for item in
    select * from (values
      ('public.accept_review_extension(uuid)', 'e6d0e28779ccc0a800721a70d272f4f3', 'be4ffa9a871e5e3300cc1d4eacf773fc'),
      ('public.request_review_extension(uuid, date, text)', '6460a21d8a5294e3f70c194b9b7e3c90', '5d75447ccaaac710981473d4d0db4c34'),
      ('public.open_extension_request(uuid)', '5eff2df13dea811988bf21a05f11f7cc', '60e2f358256535eea20ae62ca92f3cff'),
      ('public.add_review_comment(uuid, text)', '51da8cf3f3bf1ea0a02c3b4110584daf', '3b9162cb8daa3ea9a07c5ce75380d72e'),
      ('public.delete_review_comment(uuid)', 'ba115c7360fed0072dd8b5f75cf85eeb', '6113341af579c509c65c829cee85fdf9'),
      ('public.guard_sop_title()', 'ba91010058832356a764863d5e89cd73', '59add0efe62071ff4186c569ce9b97ae'),
      ('public.upload_sop_version(uuid, text, text)', 'c298837ab7d0dd28ff9d00ecd0967b02', 'ef8879eb5e01f9dc943ba8ac8640e294'),
      ('public.close_stale_compliance_checks(uuid)', '9ad80f00e03f10eedca4adc9c26be510', 'ad3e721b1f2b44a1a6fad29f8cab65cb')
    ) v(fn, live_today, repo)
  loop
    select md5(btrim(regexp_replace(p.prosrc, '[[:space:]]+', ' ', 'g'))) into live
    from pg_catalog.pg_proc p where p.oid = to_regprocedure(item.fn);
    if live is null or live not in (item.live_today, item.repo) then
      raise exception '20261231120000: the live % has a body this migration wasn''t written for (md5 %); nothing was changed. Compare it by hand.',
        item.fn, coalesce(live, 'none: the function is missing');
    end if;
  end loop;
end;
$guard$;

-- ---------- 1.1 accept_review_extension, exactly as in 20261213130000_review_extension_requests.sql ----------
create or replace function public.accept_review_extension(p_extension_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  ext public.review_extension_requests;
  request public.review_requests;
begin
  ext := public.open_extension_request(p_extension_id);
  select * into request from public.review_requests q where q.id = ext.review_request_id;
  if request.review_due_at is not null and request.review_due_at >= ext.requested_due_at then
    raise exception 'The review deadline is already on or after the requested date' using errcode = 'check_violation', hint = 'extension-not-later';
  end if;
  -- Exactly as Edit Review Deadline: the same checks, the same event and notification for the reviewer.
  perform public.change_review_deadline(request.id,
    public.hawkim_working_days_between(public.hawkim_riyadh_date(request.accepted_at), ext.requested_due_date));
  update public.review_extension_requests
  set status = 'accepted', decided_at = now(), decided_by = (select auth.uid())
  where id = ext.id;
end;
$$;

-- ---------- 1.2 request_review_extension, exactly as in 20261213130000_review_extension_requests.sql ----------
create or replace function public.request_review_extension(p_request_id uuid, p_due_date date, p_reason text)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  request public.review_requests;
  cleaned text := btrim(coalesce(p_reason, ''));
  days integer;
  due_at timestamptz;
  new_id uuid;
begin
  -- Their latest request, in the open round of the current version; locks the SOP.
  request := public.open_request(p_request_id);
  if request.status <> 'accepted' then
    raise exception 'Accept the review before asking for more time' using errcode = 'check_violation', hint = 'extension-unavailable';
  end if;
  if request.review_due_at is null then
    raise exception 'This review has no deadline to extend' using errcode = 'check_violation', hint = 'extension-unavailable';
  end if;
  if exists (select 1 from public.review_extension_requests e where e.review_request_id = request.id and e.status = 'pending') then
    raise exception 'You already asked for more time. Wait for the author''s answer.' using errcode = 'check_violation', hint = 'extension-open';
  end if;
  if length(cleaned) not between 1 and 1000 then
    raise exception 'A reason of up to 1000 characters is required' using errcode = 'check_violation';
  end if;
  if p_due_date is null or not isfinite(p_due_date) or extract(isodow from p_due_date) in (5, 6) then
    raise exception 'Choose a working day (Sunday to Thursday)' using errcode = 'check_violation', hint = 'extension-date';
  end if;
  days := public.hawkim_working_days_between(public.hawkim_riyadh_date(request.accepted_at), p_due_date);
  if days not between 1 and 3650 then
    raise exception 'Choose a date within 3650 working days of accepting' using errcode = 'check_violation', hint = 'extension-date';
  end if;
  due_at := public.hawkim_review_due_at(request.accepted_at, days);
  if due_at <= request.review_due_at then
    raise exception 'Choose a date after the current review deadline' using errcode = 'check_violation', hint = 'extension-date';
  end if;
  if due_at < now() then
    raise exception 'That date has already passed' using errcode = 'check_violation', hint = 'extension-date';
  end if;

  insert into public.review_extension_requests (sop_id, review_request_id, reviewer_id, version, previous_review_due_at, requested_due_date, requested_due_at, reason)
  select request.sop_id, request.id, request.reviewer_id, r.version, request.review_due_at, p_due_date, due_at, cleaned
  from public.review_rounds r where r.id = request.round_id
  returning id into new_id;
  update public.sops set updated_at = now() where id = request.sop_id;
  return new_id;
end;
$$;

-- ---------- 1.3 open_extension_request, exactly as in 20261213130000_review_extension_requests.sql ----------
create or replace function public.open_extension_request(p_extension_id uuid)
returns public.review_extension_requests
language plpgsql
security definer
set search_path = ''
as $$
declare
  ext public.review_extension_requests;
  sop public.sops;
begin
  select * into ext from public.review_extension_requests e
  where e.id = p_extension_id and e.organization_id = public.current_organization_id();
  if ext.id is null then
    raise exception 'This extension request doesn''t exist' using errcode = 'no_data_found';
  end if;
  select * into sop from public.sops s where s.id = ext.sop_id for update;
  perform public.assert_main_author(sop);
  -- An expiry just now can close the round, and cancel the request with it.
  perform public.withdraw_due(sop.id);
  select * into ext from public.review_extension_requests e where e.id = p_extension_id;
  if ext.status <> 'pending' then
    raise exception 'This extension request was already answered or is no longer open' using errcode = 'check_violation', hint = 'extension-closed';
  end if;
  return ext;
end;
$$;

-- ---------- 1.4 add_review_comment, exactly as in 20261213120000_reviewer_access_and_comments.sql ----------
create or replace function public.add_review_comment(p_request_id uuid, p_text text)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  request public.review_requests;
  round_version integer;
  new_comment uuid;
begin
  -- The reviewer's latest request, in the open round of the current version (locks the SOP).
  request := public.open_request(p_request_id);
  if request.status <> 'accepted' then
    raise exception 'Accept the review before adding comments' using errcode = 'check_violation';
  end if;
  if p_text is null or length(btrim(p_text)) not between 1 and 1000 then
    raise exception 'A comment of up to 1000 characters is required' using errcode = 'check_violation';
  end if;
  select r.version into round_version from public.review_rounds r where r.id = request.round_id;
  insert into public.sop_comments (sop_id, version, author_id, role, text, review_round_id, review_request_id)
  values (request.sop_id, round_version, request.reviewer_id, 'reviewer', btrim(p_text), request.round_id, request.id)
  returning id into new_comment;
  return new_comment;
end;
$$;

-- ---------- 1.5 delete_review_comment, exactly as in 20261213120000_reviewer_access_and_comments.sql ----------
create or replace function public.delete_review_comment(p_comment_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  own public.sop_comments := public.own_review_comment(p_comment_id);
  request public.review_requests;
begin
  request := public.open_request(own.review_request_id);
  if request.status <> 'accepted' then
    raise exception 'Comments are locked once the review is completed or returned' using errcode = 'check_violation', hint = 'comment-locked';
  end if;
  -- The decision's comment is only written with the decision, so nothing else points at this one.
  delete from public.sop_comments where id = own.id;
end;
$$;

-- ---------- 1.6 guard_sop_title, exactly as in 20261208140000_unique_sop_title.sql ----------
create or replace function public.guard_sop_title() returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  -- A deleted SOP (department deletion renames it 'Deleted SOP'), or an update that keeps the SOP's own title
  -- (ignoring case and spaces), always passes.
  if new.deleted_at is not null then return new; end if;
  if tg_op = 'UPDATE' and public.sop_title_key(old.title) = public.sop_title_key(new.title) then return new; end if;
  perform public.lock_organization_changes(new.organization_id);
  if public.sop_title_in_use(new.organization_id, new.title, new.id) then
    raise exception 'sop_title_taken' using errcode = '23505';
  end if;
  return new;
end;
$$;

-- ---------- 1.7 upload_sop_version, exactly as in 20261208150000_no_new_version_while_checking.sql ----------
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

-- ---------- 1.8 close_stale_compliance_checks, exactly as in 20261208150000_no_new_version_while_checking.sql ----------
create or replace function public.close_stale_compliance_checks(p_sop_id uuid)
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

commit;
