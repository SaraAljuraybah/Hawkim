-- Extension requests for a review deadline (PBI 31, SCRUM-44; PBI 32, SCRUM-45).
--
-- Before: only the main author could change a reviewer's review deadline (change_review_deadline), with
-- a number of working days. A reviewer could not ask for more time.
--
-- Now:
--   0. The live bodies of the functions this file builds on (open_request, assert_main_author,
--      change_review_deadline, can_read_review_note, hawkim_review_due_at, hawkim_add_working_days) are
--      compared (whitespace aside) with the ones it was written from. If any differs, the migration stops
--      before changing anything. None of them is changed.
--   1. review_extension_requests: a reviewer's request for a later REVIEW deadline, while their request is
--      accepted: the new date (a working day, Sunday to Thursday, ending at the end of that day in Riyadh)
--      and a reason (1 to 1000 characters, trimmed). Status pending, accepted, rejected or cancelled. At
--      most one pending per review request.
--   2. request_review_extension: the reviewer (open_request: their latest request, in the open round of
--      the current version of an SOP In Review), accepted, with a review deadline. The date must be later
--      than the current deadline, not passed, and within 3650 working days of acceptance. A new request
--      only once the last one is answered or cancelled.
--   3. accept_review_extension: the main author only. It sets the requested date through
--      change_review_deadline, exactly as Edit Review Deadline does (same rules, the same
--      'review-deadline-changed' event and notification for the reviewer). Refused when the deadline is
--      already on or after the requested date (the author changed it meanwhile): they reject it instead.
--   4. reject_review_extension: the main author only, with a justification (1 to 1000 characters,
--      trimmed), which the reviewer reads.
--   5. An open request is cancelled automatically when the review request leaves 'accepted' (Complete,
--      Return, removed; declined and expired never get here), when its round closes, and when the SOP
--      leaves In Review, gets a new current version or is deleted (triggers; no function changes).
--   6. Who reads them: the reviewer who asked, the main author and the co-authors
--      (can_read_review_note), within their organization. Notifications are worked out in the app from
--      these rows (a new request: the main author and co-authors; a rejection: the reviewer). In-app only.
--
-- No change to existing functions or rules. No Edge Function to redeploy.
-- Undo: supabase/scripts/rollback_review_extension_requests.sql

begin;

-- ---------- 0. The live functions are the ones this migration was written from ----------
do $$
declare
  fn record;
  live text;
begin
  for fn in
    select * from (values
      ('public.open_request(uuid)', 'f9ef671b5fe3a587ac5954a9ba37024c'),
      ('public.assert_main_author(public.sops)', '5b235b9119f0bd3ed8a44642be78c53e'),
      ('public.change_review_deadline(uuid, integer)', '6d82cc39b34847f7834ceaf91aca9d19'),
      ('public.can_read_review_note(uuid, uuid[])', 'ea4a4aefb91372d0bd2b7776ce6a93c3'),
      ('public.hawkim_review_due_at(timestamp with time zone, integer)', 'df6770c3a53f100f59184be95411fd94'),
      ('public.hawkim_add_working_days(date, integer)', '1cb09fd3c4156321ab3678862993e150')
    ) as expected (signature, hash)
  loop
    select md5(btrim(regexp_replace(p.prosrc, '[[:space:]]+', ' ', 'g'))) into live
    from pg_catalog.pg_proc p where p.oid = fn.signature::regprocedure;
    if live is distinct from fn.hash then
      raise exception '20261213130000: the live % differs from the body this migration was written from (md5 %); nothing was changed. Compare them by hand.', fn.signature, live;
    end if;
  end loop;
end;
$$;

-- ---------- Working days between two dates ----------
-- Working days (Sunday to Thursday) after p_from up to and including p_to; 0 when p_to isn't later.
-- Above 3650 it only says "more than 3650", so a far date costs nothing.
create function public.hawkim_working_days_between(p_from date, p_to date)
returns integer
language plpgsql
immutable
parallel safe
set search_path = pg_catalog
as $$
begin
  if p_from is null or p_to is null or not isfinite(p_from) or not isfinite(p_to) then
    raise exception using errcode = '22023', message = 'Two finite dates are required';
  end if;
  if p_to <= p_from then
    return 0;
  end if;
  if p_to - p_from > 5200 then
    return 3651;
  end if;
  return (select count(*)::integer from generate_series(p_from + 1, p_to, interval '1 day') g
          where extract(isodow from g) not in (5, 6));
end;
$$;
revoke execute on function public.hawkim_working_days_between(date, date) from public, anon, authenticated;

-- ---------- 1. The table ----------
create table public.review_extension_requests (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations (id),
  sop_id uuid not null,
  review_request_id uuid not null,
  reviewer_id uuid not null,
  version integer not null check (version >= 1),
  previous_review_due_at timestamptz not null,
  requested_due_date date not null,
  requested_due_at timestamptz not null,
  reason text not null check (length(btrim(reason)) between 1 and 1000),
  status text not null default 'pending' check (status in ('pending', 'accepted', 'rejected', 'cancelled')),
  created_at timestamptz not null default now(),
  decided_at timestamptz,
  decided_by uuid,
  justification text check (justification is null or length(btrim(justification)) between 1 and 1000),
  constraint review_extension_requests_organization_id_id_key unique (organization_id, id),
  constraint review_extension_requests_sop_id_fkey foreign key (organization_id, sop_id)
    references public.sops (organization_id, id) on delete cascade,
  constraint review_extension_requests_review_request_id_fkey foreign key (organization_id, review_request_id)
    references public.review_requests (organization_id, id) on delete cascade,
  constraint review_extension_requests_reviewer_id_fkey foreign key (organization_id, reviewer_id)
    references public.profiles (organization_id, id),
  constraint review_extension_requests_decided_by_fkey foreign key (organization_id, decided_by)
    references public.profiles (organization_id, id),
  constraint review_extension_requests_decision check (
    (status = 'pending' and decided_at is null and decided_by is null and justification is null)
    or (status = 'accepted' and decided_at is not null and decided_by is not null and justification is null)
    or (status = 'rejected' and decided_at is not null and decided_by is not null and justification is not null)
    or (status = 'cancelled' and decided_at is not null and decided_by is null and justification is null))
);

comment on table public.review_extension_requests is
  'A reviewer''s request for a later review deadline (PBI 31). Written only through request_review_extension, accept_review_extension and reject_review_extension; cancelled automatically when the review ends for that request.';

create unique index review_extension_requests_one_open on public.review_extension_requests (review_request_id) where status = 'pending';
create index review_extension_requests_sop_id_idx on public.review_extension_requests (sop_id);

create trigger a0_organization before insert or update of organization_id on public.review_extension_requests
  for each row execute function public.set_row_organization('sops', 'sop_id', 'uuid');

alter table public.review_extension_requests enable row level security;

create policy "Same organization only" on public.review_extension_requests as restrictive for all
  using (organization_id = (select public.current_organization_id()))
  with check (organization_id = (select public.current_organization_id()));

-- The reviewer who asked, the main author and the co-authors.
create policy "People can read the extension requests they may see" on public.review_extension_requests
  for select to authenticated
  using (public.can_read_review_note(sop_id, array[reviewer_id]));

revoke all on table public.review_extension_requests from anon, authenticated;
grant select on table public.review_extension_requests to authenticated;

-- ---------- 2. The reviewer asks ----------
create function public.request_review_extension(p_request_id uuid, p_due_date date, p_reason text)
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
revoke execute on function public.request_review_extension(uuid, date, text) from public, anon;
grant execute on function public.request_review_extension(uuid, date, text) to authenticated;

-- ---------- 3 and 4. The main author answers ----------
-- Internal: the caller's open extension request, with its SOP locked and the main author checked.
create function public.open_extension_request(p_extension_id uuid)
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
revoke execute on function public.open_extension_request(uuid) from public, anon, authenticated;

create function public.accept_review_extension(p_extension_id uuid)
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
revoke execute on function public.accept_review_extension(uuid) from public, anon;
grant execute on function public.accept_review_extension(uuid) to authenticated;

create function public.reject_review_extension(p_extension_id uuid, p_justification text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  ext public.review_extension_requests;
  cleaned text := btrim(coalesce(p_justification, ''));
begin
  ext := public.open_extension_request(p_extension_id);
  if length(cleaned) not between 1 and 1000 then
    raise exception 'A justification of up to 1000 characters is required' using errcode = 'check_violation';
  end if;
  update public.review_extension_requests
  set status = 'rejected', decided_at = now(), decided_by = (select auth.uid()), justification = cleaned
  where id = ext.id;
  update public.sops set updated_at = now() where id = ext.sop_id;
end;
$$;
revoke execute on function public.reject_review_extension(uuid, text) from public, anon;
grant execute on function public.reject_review_extension(uuid, text) to authenticated;

-- ---------- 5. Cancelled automatically when the review ends for the request ----------
create function public.cancel_extensions_of_request() returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  update public.review_extension_requests set status = 'cancelled', decided_at = now()
  where review_request_id = new.id and status = 'pending';
  return null;
end;
$$;
revoke execute on function public.cancel_extensions_of_request() from public, anon, authenticated;

create trigger review_requests_cancel_extensions after update of status on public.review_requests
  for each row when (new.status is distinct from old.status and new.status <> 'accepted')
  execute function public.cancel_extensions_of_request();

create function public.cancel_extensions_of_round() returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  update public.review_extension_requests e set status = 'cancelled', decided_at = now()
  from public.review_requests q
  where q.id = e.review_request_id and q.round_id = new.id and e.status = 'pending';
  return null;
end;
$$;
revoke execute on function public.cancel_extensions_of_round() from public, anon, authenticated;

create trigger review_rounds_cancel_extensions after update of status on public.review_rounds
  for each row when (new.status is distinct from old.status and new.status <> 'open')
  execute function public.cancel_extensions_of_round();

create function public.cancel_extensions_of_sop() returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  update public.review_extension_requests e set status = 'cancelled', decided_at = now()
  where e.sop_id = new.id and e.status = 'pending'
    and (new.status <> 'in-review' or new.deleted_at is not null or e.version <> new.current_version);
  return null;
end;
$$;
revoke execute on function public.cancel_extensions_of_sop() from public, anon, authenticated;

create trigger sops_cancel_extensions after update of status, current_version, deleted_at on public.sops
  for each row when (new.status is distinct from old.status or new.current_version is distinct from old.current_version
    or new.deleted_at is distinct from old.deleted_at)
  execute function public.cancel_extensions_of_sop();

notify pgrst, 'reload schema';

commit;
