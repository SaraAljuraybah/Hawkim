-- Deleting a published GVP version that no compliance check used.
--
-- Until now only an added version (guideline_version_drafts, delete_guideline_draft) could be deleted:
-- every published version showed "Versions that were used for compliance checks can't be deleted.",
-- even one no check ever used. Now a published version can be deleted when
-- - it isn't its organization's current version (current_guideline_version: deleting it would
--   silently make an older version current), hint 'current', and
-- - no compliance check used it (used_by_checks: a compliance_checks row of any status, failed and
--   cancelled included, or a finding on one of its requirements), hint 'used'.
--
-- What points to a published version (every foreign key, checked on the live database, 29 Nov 2026):
--   guideline_requirements.guideline_version_id -> guideline_versions   (deleted with it)
--   sample_findings.guideline_version_id        -> guideline_versions   (deleted with it)
--   sample_findings.requirement_id              -> guideline_requirements (deleted with it)
--   compliance_checks.guideline_version_id      -> guideline_versions   (refused: 'used')
--   compliance_findings.requirement_id          -> guideline_requirements (refused: 'used')
-- None of them cascades, so the function deletes in that order.
--
-- Its files: the PDF (storage_path, guideline-files) and the index folder (index_path,
-- guideline-indexes). The function returns both; the browser removes them as the signed-in admin,
-- as it does for a deleted added version. guideline-files already lets an admin remove a file no
-- version uses (is_unused_guideline_path). guideline-indexes had no browser policy at all (only the
-- compliance service wrote to it), so this adds the same rule for it: an admin may list and remove
-- objects in their organization's "<organization>/versions/<id>/" folders that no published or
-- added version uses (is_unused_guideline_index_path). A folder left behind is only unused storage.
--
-- used_by_checks(guideline_versions) is also a computed column: the browser reads it with the
-- versions (select ..., used_by_checks), so the Delete button follows the database.
--
-- Undo: drop function public.delete_guideline_version(uuid), public.used_by_checks(public.guideline_versions)
-- and public.is_unused_guideline_index_path(text), and the two "unused guideline indexes" policies.

begin;

-- ---------- Was it used by a compliance check? ----------

-- Any check on it, whatever its status, or any finding on one of its requirements (which only a
-- check on it should have). Only in the caller's organization: false for another organization's row.
create or replace function public.used_by_checks(p_version public.guideline_versions)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select p_version.organization_id = public.current_organization_id()
    and (
      exists (select 1 from public.compliance_checks c where c.guideline_version_id = p_version.id)
      or exists (
        select 1 from public.compliance_findings f
        join public.guideline_requirements r on r.id = f.requirement_id
        where r.guideline_version_id = p_version.id
      )
    );
$$;

-- ---------- Delete a published version ----------

CREATE OR REPLACE FUNCTION public.delete_guideline_version(p_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_existing public.guideline_versions;
  v_organization uuid := public.current_organization_id();
begin
  if not public.can_manage_organization() then
    raise exception 'Administrator required' using errcode = '42501';
  end if;
  perform public.lock_organization_changes(v_organization);
  if not public.can_manage_organization() then
    raise exception 'Administrator required' using errcode = '42501';
  end if;

  -- FOR UPDATE also makes a check being started on it wait (its foreign key), then fail once it's gone.
  select * into v_existing from public.guideline_versions g where g.id = p_id and g.organization_id = v_organization for update;
  if not found then
    raise exception 'Guideline version not found' using errcode = 'P0002';
  end if;

  if public.current_guideline_version(v_organization) = v_existing.id then
    raise exception 'The current version can''t be deleted' using errcode = 'check_violation', hint = 'current';
  end if;
  if public.used_by_checks(v_existing) then
    raise exception 'Versions that were used for compliance checks can''t be deleted' using errcode = 'check_violation', hint = 'used';
  end if;

  delete from public.sample_findings s
  where s.organization_id = v_organization
    and (s.guideline_version_id = v_existing.id
         or s.requirement_id in (select r.id from public.guideline_requirements r where r.guideline_version_id = v_existing.id));
  delete from public.guideline_requirements r where r.organization_id = v_organization and r.guideline_version_id = v_existing.id;
  delete from public.guideline_versions g where g.id = v_existing.id;

  insert into public.organization_management_audit (actor_id, action, entity_id, details)
  values ((select auth.uid()), 'delete-guideline-version', v_existing.id::text,
    jsonb_build_object('version', v_existing.version, 'name', v_existing.name, 'published', true,
                       'storage_path', v_existing.storage_path, 'index_path', v_existing.index_path));

  -- The files for the browser to remove (null when it has none).
  return jsonb_build_object('outcome', 'deleted', 'storage_path', v_existing.storage_path, 'index_path', v_existing.index_path);
end;
$function$;

-- ---------- Removing a deleted version's index ----------

-- An object in one of the caller's organization's index folders that no version uses: not under a
-- published version's index_path (or the folder of the added version it came from), nor an added
-- version's folder.
create or replace function public.is_unused_guideline_index_path(p_path text)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select starts_with(p_path, public.current_organization_id()::text || '/versions/')
     and not exists (
       select 1 from public.guideline_versions g
       where (g.index_path is not null and starts_with(p_path, g.index_path || '/'))
          or (g.draft_id is not null and starts_with(p_path, g.organization_id::text || '/versions/' || g.draft_id::text || '/'))
     )
     and not exists (
       select 1 from public.guideline_version_drafts d
       where (d.index_path is not null and starts_with(p_path, d.index_path || '/'))
          or starts_with(p_path, d.organization_id::text || '/versions/' || d.id::text || '/')
     );
$$;

drop policy if exists "Admins can list unused guideline indexes" on storage.objects;
create policy "Admins can list unused guideline indexes"
  on storage.objects for select to authenticated
  using (bucket_id = 'guideline-indexes' and (select public.can_manage_organization()) and public.is_unused_guideline_index_path(name));

drop policy if exists "Admins can remove unused guideline indexes" on storage.objects;
create policy "Admins can remove unused guideline indexes"
  on storage.objects for delete to authenticated
  using (bucket_id = 'guideline-indexes' and (select public.can_manage_organization()) and public.is_unused_guideline_index_path(name));

-- ---------- Owner and grants ----------

alter function public.used_by_checks(public.guideline_versions) owner to postgres;
alter function public.delete_guideline_version(uuid) owner to postgres;
alter function public.is_unused_guideline_index_path(text) owner to postgres;

revoke all on function public.used_by_checks(public.guideline_versions) from public, anon, authenticated, service_role;
revoke all on function public.delete_guideline_version(uuid) from public, anon, authenticated, service_role;
revoke all on function public.is_unused_guideline_index_path(text) from public, anon, authenticated, service_role;

-- Read with the versions by every signed-in user; the compliance service (service_role) reads the
-- versions without it.
grant execute on function public.used_by_checks(public.guideline_versions) to authenticated;
grant execute on function public.delete_guideline_version(uuid) to authenticated;
-- The storage policies call it as the signed-in admin.
grant execute on function public.is_unused_guideline_index_path(text) to authenticated;

notify pgrst, 'reload schema';

commit;
