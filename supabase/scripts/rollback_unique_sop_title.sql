-- Undo 20261208140000_unique_sop_title.sql: the trigger and guard_sop_title() / sop_title_in_use() / sop_title_key()
-- dropped; create_sop() as in 20261026120000_sops_and_versions.sql and update_sop_details() as in
-- 20261113140000_update_sop_details.sql (same grants). No row changes.

begin;

drop trigger sops_title_guard on public.sops;
drop function public.guard_sop_title();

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

  update public.sops set title = new_title, description = new_description, updated_at = now() where id = p_sop_id;
end;
$$;

drop function public.sop_title_in_use(uuid, text, uuid);
drop function public.sop_title_key(text);

notify pgrst, 'reload schema';

commit;
