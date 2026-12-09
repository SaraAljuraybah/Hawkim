-- An SOP title is used once within its organization (Release 1).
--
-- Rule: within one organization, an SOP title (trimmed, ignoring case, runs of spaces counted as one) belongs to at
-- most ONE SOP that isn't deleted (deleted_at is null), whatever its status or department. Deleted SOPs don't count.
-- The code rule (sops_organization_id_code_key) is unchanged.
--
-- New saves only. The live database already has SOPs sharing a title (two organizations, MedCare among them), so
-- there is no unique index and NO existing SOP is changed, renamed, merged or deleted. Saving an SOP that keeps its
-- own title (ignoring case and spaces) is always allowed; a new version never changes the title (upload_sop_version
-- doesn't write it), so it is never refused.
--
-- The paths that write public.sops.title:
--   create_sop          Add SOP: the title typed by the author                 -> checked here
--   update_sop_details  Edit SOP Details: the main author renames the SOP      -> checked here
--   delete_department, begin/ack_department_file_deletion (department deletion): set title to 'Deleted SOP' together
--                       with deleted_at -> a deleted SOP, so never refused
-- No Edge Function writes a title (delete-sop deletes the row).
--
--   1. sop_title_key(): the compared form of a title; sop_title_in_use(): whether another SOP of the organization,
--      not deleted, has it.
--   2. create_sop and update_sop_details take the organization-changes lock (as the other uniqueness checks do) and
--      refuse a title in use: 'sop_title_taken' (23505), after their existing checks. The website shows "An SOP with
--      this title already exists in your organization." under Title. Bodies as in
--      20261026120000_sops_and_versions.sql and 20261113140000_update_sop_details.sql with the check added
--      (update_sop_details takes the lock before locking the SOP row, the order every other locker uses); same
--      signatures, SECURITY DEFINER, search_path and grants.
--   3. guard_sop_title(): BEFORE INSERT OR UPDATE OF title on public.sops, the same rule on every other path. It
--      takes the same lock, so two saves at the same moment can't both pass.
--
-- No Edge Function to redeploy.
-- Undo: supabase/scripts/rollback_unique_sop_title.sql

begin;

-- ---------- 1. The check ----------
create function public.sop_title_key(p_title text)
returns text
language sql
immutable
set search_path = ''
as $$
  select pg_catalog.lower(pg_catalog.regexp_replace(pg_catalog.btrim(coalesce(p_title, '')), '[[:space:]]+', ' ', 'g'));
$$;
alter function public.sop_title_key(text) owner to postgres;
revoke all on function public.sop_title_key(text) from public, anon, authenticated;

create function public.sop_title_in_use(p_organization_id uuid, p_title text, p_except_sop uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select public.sop_title_key(p_title) <> '' and exists (
    select 1 from public.sops s
    where s.organization_id = p_organization_id and s.deleted_at is null and s.id is distinct from p_except_sop
      and public.sop_title_key(s.title) = public.sop_title_key(p_title));
$$;
alter function public.sop_title_in_use(uuid, text, uuid) owner to postgres;
revoke all on function public.sop_title_in_use(uuid, text, uuid) from public, anon, authenticated;

-- ---------- 2. create_sop ----------
create or replace function public.create_sop(p_title text, p_description text, p_department_id text, p_storage_path text, p_file_name text)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  actor uuid := (select auth.uid());
  upload record;
  new_id uuid;
begin
  if not public.has_role('author') then
    raise exception 'An active Author account is required to create an SOP' using errcode = 'insufficient_privilege';
  end if;
  if p_department_id is distinct from (select p.department_id from public.profiles p where p.id = actor) then
    raise exception 'SOPs can only be created in your home department' using errcode = 'check_violation';
  end if;
  if not exists (select 1 from public.departments d where d.id = p_department_id and d.removed_at is null) then
    raise exception 'The home department is unavailable' using errcode = 'check_violation';
  end if;
  if p_title is null or length(btrim(p_title)) not between 1 and 100 then
    raise exception 'A title of up to 100 characters is required' using errcode = 'check_violation';
  end if;
  if length(btrim(coalesce(p_description, ''))) > 1000 then
    raise exception 'The description must be at most 1000 characters' using errcode = 'check_violation';
  end if;
  -- 20261208140000: one title per SOP of the organization that isn't deleted.
  perform public.lock_organization_changes(public.current_organization_id());
  if public.sop_title_in_use(public.current_organization_id(), p_title, null) then
    raise exception 'sop_title_taken' using errcode = '23505';
  end if;

  select * into upload from public.check_sop_file(p_storage_path, p_file_name);

  insert into public.sops (title, description, department_id, author_id, current_version)
  values (btrim(p_title), btrim(coalesce(p_description, '')), p_department_id, actor, 1)
  returning id into new_id;

  insert into public.sop_versions (sop_id, version, file_name, file_type, storage_path, file_size, uploaded_by)
  values (new_id, 1, btrim(p_file_name), upload.file_type, p_storage_path, upload.file_size, actor);

  insert into public.timeline_events (sop_id, type, actor_id, version)
  values (new_id, 'version-uploaded', actor, 1);

  return new_id;
end;
$$;

-- ---------- 2. update_sop_details ----------
create or replace function public.update_sop_details(p_sop_id uuid, p_title text, p_description text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  actor uuid := (select auth.uid());
  sop public.sops;
  new_title text := btrim(coalesce(p_title, ''));
  new_description text := btrim(coalesce(p_description, ''));
begin
  -- 20261208140000: the organization-changes lock first, then the SOP row (the order every other locker uses).
  perform public.lock_organization_changes(public.current_organization_id());
  select * into sop from public.sops s where s.id = p_sop_id for update;
  if not found or not public.has_role('author') or sop.author_id <> actor then
    raise exception 'Only the main author can change the SOP details' using errcode = 'insufficient_privilege';
  end if;
  if sop.status = 'published' then
    raise exception 'The SOP details can''t change once the SOP is published' using errcode = 'check_violation';
  end if;
  if length(new_title) not between 1 and 100 then
    raise exception 'The title is required and must be at most 100 characters' using errcode = 'check_violation';
  end if;
  if length(new_description) > 1000 then
    raise exception 'The description must be at most 1000 characters' using errcode = 'check_violation';
  end if;
  -- 20261208140000: one title per SOP of the organization that isn't deleted. Keeping the SOP's own title (even one
  -- shared before this rule) is never refused.
  if public.sop_title_key(new_title) <> public.sop_title_key(sop.title)
    and public.sop_title_in_use(sop.organization_id, new_title, sop.id) then
    raise exception 'sop_title_taken' using errcode = '23505';
  end if;

  update public.sops set title = new_title, description = new_description, updated_at = now() where id = p_sop_id;
end;
$$;

-- ---------- 3. The rule, on every path ----------
create function public.guard_sop_title() returns trigger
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
alter function public.guard_sop_title() owner to postgres;
revoke all on function public.guard_sop_title() from public, anon, authenticated;

-- Named after a0_organization (20261116120000), which sets organization_id: BEFORE triggers run in name order.
create trigger sops_title_guard before insert or update of title on public.sops
  for each row execute function public.guard_sop_title();

notify pgrst, 'reload schema';

commit;
