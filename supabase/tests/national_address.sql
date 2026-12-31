-- Tests for 20261230120000_national_address.sql: the National address (building number, street name, district,
-- city, postal code) or a Google Maps link, one of the two, on Request Hawkim and the Organization Profile; the
-- other one stored empty; the old address kept unchanged; and the old signatures refused.
-- Request Hawkim calls are made as the access-requests Edge Function makes them (role service_role).
-- Only for a disposable LOCAL database with every migration and the seed applied; never the shared project.
-- Everything is rolled back.
begin;
set local plpgsql.check_asserts = on;

-- Expects the statement to fail with this SQLSTATE and, when given, this hint.
create function pg_temp.expect_error(p_sql text, p_state text, p_hint text default null) returns void
language plpgsql as $$
declare rejected boolean := false; v_hint text;
begin
  begin execute p_sql;
  exception when others then
    get stacked diagnostics v_hint = pg_exception_hint;
    if sqlstate <> p_state then raise; end if;
    if p_hint is not null and v_hint is distinct from p_hint then
      raise exception 'Expected hint % but got % from %', p_hint, v_hint, p_sql;
    end if;
    rejected := true;
  end;
  assert rejected, 'Expected ' || p_state || coalesce(' (' || p_hint || ')', '') || ' from ' || p_sql;
end;
$$;
create function pg_temp.act_as(p_user uuid, p_role text default 'authenticated') returns void
language plpgsql as $$
begin
  perform set_config('role', p_role, true);
  perform set_config('request.jwt.claim.sub', coalesce(p_user::text, ''), true);
end;
$$;
create function pg_temp.as_owner() returns void
language plpgsql as $$
begin
  perform set_config('role', 'postgres', true);
  perform set_config('request.jwt.claim.sub', '', true);
end;
$$;
-- submit_access_request (18 arguments) with a unique organization and email, and this location: the choice
-- ('national' unless given), the National address and the link.
create function pg_temp.submit_sql(p_n integer, p_building text, p_street text, p_district text, p_city text, p_postal text,
  p_maps_url text default null, p_location text default 'national') returns text
language sql as $$
  select format('select public.submit_access_request(%L, %L, null, %L, %L, 10, null, %L, %L, %L, %L, %L, %L, %L, %L, %L, null, %L)',
    'NA Pharma ' || p_n, 'Request Person', 'na-' || p_n || '@test.invalid', '+966500000000', repeat('a', 64),
    'info-' || p_n || '@na.test', p_location, p_building, p_street, p_district, p_city, p_postal, p_maps_url, 'Makes medicines.')
$$;
-- save_organization_profile (11 arguments) with this location: the choice ('national' unless given), the National
-- address and the link.
create function pg_temp.save_sql(p_building text, p_street text, p_district text, p_city text, p_postal text,
  p_maps_url text default null, p_location text default 'national') returns text
language sql as $$
  select format('select public.save_organization_profile(%L, %L, %L, %L, %L, %L, %L, %L, %L, %L, null)',
    'NA Org', 'org@na.test', 'About us.', p_location, p_building, p_street, p_district, p_city, p_postal, p_maps_url)
$$;
grant execute on function pg_temp.expect_error(text, text, text), pg_temp.act_as(uuid, text), pg_temp.as_owner(),
  pg_temp.submit_sql(integer, text, text, text, text, text, text, text), pg_temp.save_sql(text, text, text, text, text, text, text) to public;

-- MedCare (the seed's organization) with a Super Admin, an Admin and an old single-text address.
insert into auth.users (id, email, aud, role)
select ('9c000000-0000-4000-8000-' || lpad(n::text, 12, '0'))::uuid, 'na-user-' || n || '@test.invalid', 'authenticated', 'authenticated'
from generate_series(1, 4) n;
insert into public.profiles (id, full_name, email, initials, organization_id)
select ('9c000000-0000-4000-8000-' || lpad(n::text, 12, '0'))::uuid, 'NA Person ' || n, 'na-user-' || n || '@test.invalid', 'NA',
  (select o.id from public.organizations o order by o.created_at, o.id limit 1)
from generate_series(1, 2) n;
insert into public.user_roles (user_id, role) values
  ('9c000000-0000-4000-8000-000000000001', 'admin'), ('9c000000-0000-4000-8000-000000000002', 'admin');
alter table public.organizations disable trigger user;
update public.organizations set super_admin_id = '9c000000-0000-4000-8000-000000000001', super_admin_assigned_at = now()
where id = (select o.id from public.organizations o order by o.created_at, o.id limit 1);
alter table public.organizations enable trigger user;
update public.organizations set address = 'Old Road 1, Riyadh', building_number = null, street_name = null, district = null,
  city = null, postal_code = null
where id = (select o.id from public.organizations o order by o.created_at, o.id limit 1);

do $$
declare
  super constant uuid := '9c000000-0000-4000-8000-000000000001';
  admin constant uuid := '9c000000-0000-4000-8000-000000000002';
  medcare uuid := (select o.id from public.organizations o order by o.created_at, o.id limit 1);
  v_id uuid;
  v_request public.access_requests;
  v_org public.organizations;
  v_profile jsonb;
  v_row record;
  v_audit jsonb;
begin
  -- ---------- Grants and the shape of the functions ----------
  -- get_access_request was dropped and created again: the same owner, SECURITY DEFINER, search_path and grants as
  -- before the migration (service_role only).
  select p.proowner::regrole::text as owner, p.proacl::text as acl, p.prosecdef, p.proconfig::text as config into v_row
  from pg_proc p where p.oid = 'public.get_access_request(uuid, text)'::regprocedure;
  assert v_row.owner = 'postgres', 'get_access_request: owner ' || v_row.owner;
  assert v_row.acl = '{postgres=X/postgres,service_role=X/postgres}', 'get_access_request: grants ' || v_row.acl;
  assert v_row.prosecdef and v_row.config = '{"search_path=\"\""}', 'get_access_request: security definer, empty search_path';
  assert not has_function_privilege('anon', 'public.get_access_request(uuid, text)', 'execute')
    and not has_function_privilege('authenticated', 'public.get_access_request(uuid, text)', 'execute')
    and has_function_privilege('service_role', 'public.get_access_request(uuid, text)', 'execute'), 'get_access_request: service_role only';
  -- The new submit_access_request: service_role only, like the old one.
  assert not has_function_privilege('anon', 'public.submit_access_request(text, text, text, text, text, integer, text, text, text, text, text, text, text, text, text, text, text, text)', 'execute')
    and not has_function_privilege('authenticated', 'public.submit_access_request(text, text, text, text, text, integer, text, text, text, text, text, text, text, text, text, text, text, text)', 'execute')
    and has_function_privilege('service_role', 'public.submit_access_request(text, text, text, text, text, integer, text, text, text, text, text, text, text, text, text, text, text, text)', 'execute'),
    'submit_access_request (18): service_role only';
  -- The new save_organization_profile: authenticated only, like the old one.
  assert has_function_privilege('authenticated', 'public.save_organization_profile(text, text, text, text, text, text, text, text, text, text, text)', 'execute')
    and not has_function_privilege('anon', 'public.save_organization_profile(text, text, text, text, text, text, text, text, text, text, text)', 'execute')
    and not has_function_privilege('service_role', 'public.save_organization_profile(text, text, text, text, text, text, text, text, text, text, text)', 'execute'),
    'save_organization_profile (11): authenticated only';
  -- The helpers are internal.
  assert not has_function_privilege('authenticated', 'public.national_address_digits(text)', 'execute')
    and not has_function_privilege('anon', 'public.national_address_digits(text)', 'execute')
    and not has_function_privilege('service_role', 'public.national_address_digits(text)', 'execute'), 'national_address_digits is internal';
  assert not has_function_privilege('authenticated', 'public.national_address_problem(text, text, text, text, text)', 'execute')
    and not has_function_privilege('service_role', 'public.national_address_problem(text, text, text, text, text)', 'execute'),
    'national_address_problem is internal';

  -- ---------- The helpers ----------
  assert public.national_address_digits(' ١٢٣٤ ') = '1234', 'Arabic-Indic digits become 0-9, trimmed';
  assert public.national_address_digits('٠٩٨٧6') = '09876', 'mixed digits';
  assert public.national_address_problem('1234', 'King Fahd Road', 'Al Olaya', 'Riyadh', '12345') is null, 'a valid address';
  assert public.national_address_problem('123', 's', 'd', 'c', '12345') = 'building-number';
  assert public.national_address_problem('12345', 's', 'd', 'c', '12345') = 'building-number';
  assert public.national_address_problem('12a4', 's', 'd', 'c', '12345') = 'building-number';
  assert public.national_address_problem('1234', '', 'd', 'c', '12345') = 'street-name';
  assert public.national_address_problem('1234', repeat('s', 101), 'd', 'c', '12345') = 'street-name';
  assert public.national_address_problem('1234', 's', '', 'c', '12345') = 'district';
  assert public.national_address_problem('1234', 's', 'd', e'Riy\nadh', '12345') = 'city';
  assert public.national_address_problem('1234', 's', 'd', 'c', '1234') = 'postal-code';
  assert public.national_address_problem('1234', 's', 'd', 'c', '123456') = 'postal-code';
  assert public.national_address_problem('1234', repeat('ش', 100), 'العليا', 'الرياض', '12345') is null, 'Arabic text, 100 characters';

  -- ---------- submit_access_request (the access-requests Edge Function) ----------
  perform pg_temp.act_as(null, 'service_role');
  -- The location is one of two: 'national' or 'maps'.
  perform pg_temp.expect_error(pg_temp.submit_sql(1, '1234', 'Street', 'District', 'City', '12345', null, null), 'P0001', 'organization-location');
  perform pg_temp.expect_error(pg_temp.submit_sql(1, '1234', 'Street', 'District', 'City', '12345', 'https://maps.google.com/?q=x', 'both'),
    'P0001', 'organization-location');
  -- National address: each of the five is required, with its own hint (a Google Maps link doesn't replace them).
  perform pg_temp.expect_error(pg_temp.submit_sql(1, '1234', 'Street', 'District', 'City', null, 'https://maps.google.com/?q=x'),
    'P0001', 'organization-postal-code');
  perform pg_temp.expect_error(pg_temp.submit_sql(1, null, 'Street', 'District', 'City', '12345'), 'P0001', 'organization-building-number');
  perform pg_temp.expect_error(pg_temp.submit_sql(1, '1234', '  ', 'District', 'City', '12345'), 'P0001', 'organization-street-name');
  perform pg_temp.expect_error(pg_temp.submit_sql(1, '1234', 'Street', null, 'City', '12345'), 'P0001', 'organization-district');
  perform pg_temp.expect_error(pg_temp.submit_sql(1, '1234', 'Street', 'District', '', '12345'), 'P0001', 'organization-city');
  perform pg_temp.expect_error(pg_temp.submit_sql(1, '1234', 'Street', 'District', 'City', null), 'P0001', 'organization-postal-code');
  -- Formats.
  perform pg_temp.expect_error(pg_temp.submit_sql(1, '123', 'Street', 'District', 'City', '12345'), 'P0001', 'organization-building-number');
  perform pg_temp.expect_error(pg_temp.submit_sql(1, '1234', 'Street', 'District', 'City', '1234X'), 'P0001', 'organization-postal-code');
  perform pg_temp.expect_error(pg_temp.submit_sql(1, '1234', repeat('s', 101), 'District', 'City', '12345'), 'P0001', 'organization-street-name');
  -- Google Maps link: required, and checked (the National address doesn't replace it).
  perform pg_temp.expect_error(pg_temp.submit_sql(1, '1234', 'Street', 'District', 'City', '12345', null, 'maps'),
    'P0001', 'organization-maps-url');
  perform pg_temp.expect_error(pg_temp.submit_sql(1, '1234', 'Street', 'District', 'City', '12345', '  ', 'maps'),
    'P0001', 'organization-maps-url');
  perform pg_temp.expect_error(pg_temp.submit_sql(1, null, null, null, null, null, 'https://www.youtube.com/watch?v=x', 'maps'),
    'P0001', 'organization-maps-url');
  perform pg_temp.expect_error(pg_temp.submit_sql(1, null, null, null, null, null, 'http://maps.google.com/?q=x', 'maps'),
    'P0001', 'organization-maps-url');
  -- Google Maps link chosen: the link is stored and the National address is stored empty, whatever was sent.
  execute pg_temp.submit_sql(2, '1234', 'Street', 'District', 'City', '12345', ' https://maps.app.goo.gl/abc ', 'maps') into v_id;
  perform pg_temp.as_owner();
  select * into v_request from public.access_requests r where r.id = v_id;
  assert v_request.organization_maps_url = 'https://maps.app.goo.gl/abc', 'maps: the link stored, trimmed';
  assert v_request.organization_building_number is null and v_request.organization_street_name is null
    and v_request.organization_district is null and v_request.organization_city is null
    and v_request.organization_postal_code is null, 'maps: the National address stored empty';
  begin
    -- Accepted: the new organization gets the link and no National address.
    update public.access_requests set review_token_hash = repeat('c', 64) where id = v_id;
    perform pg_temp.act_as(null, 'service_role');
    perform public.accept_access_request(v_id, repeat('c', 64), '9c000000-0000-4000-8000-000000000003', 'unused');
    perform pg_temp.as_owner();
    select * into v_org from public.organizations o where o.access_request_id = v_id;
    assert v_org.maps_url = 'https://maps.app.goo.gl/abc' and v_org.building_number is null and v_org.street_name is null
      and v_org.district is null and v_org.city is null and v_org.postal_code is null and v_org.address is null,
      'accept: the Google Maps link copied';
    raise exception 'undo' using errcode = 'P0099';
  exception when sqlstate 'P0099' then null;
  end;
  perform pg_temp.act_as(null, 'service_role');
  -- National address chosen: a Google Maps link sent too is stored empty (and isn't checked).
  execute pg_temp.submit_sql(3, '1234', 'Street', 'District', 'City', '12345', 'https://www.youtube.com/watch?v=x') into v_id;
  perform pg_temp.as_owner();
  select * into v_request from public.access_requests r where r.id = v_id;
  assert v_request.organization_maps_url is null and v_request.organization_building_number = '1234', 'national: the link stored empty';
  perform pg_temp.act_as(null, 'service_role');
  -- Valid, with Arabic-Indic digits, Arabic text, surrounding spaces, and no Google Maps link.
  execute pg_temp.submit_sql(1, ' ٧٤٢١ ', ' طريق الملك فهد ', 'العليا', ' Riyadh ', '١٢٣٣٣') into v_id;
  perform pg_temp.as_owner();
  select * into v_request from public.access_requests r where r.id = v_id;
  assert v_request.organization_building_number = '7421' and v_request.organization_postal_code = '12333', 'digits converted';
  assert v_request.organization_street_name = 'طريق الملك فهد' and v_request.organization_district = 'العليا'
    and v_request.organization_city = 'Riyadh', 'text trimmed';
  assert v_request.organization_maps_url is null and v_request.organization_address is null, 'no link, no old address';

  -- get_access_request returns the five (and the old address column).
  perform pg_temp.act_as(null, 'service_role');
  select * into v_row from public.get_access_request(v_id, repeat('a', 64));
  assert v_row.organization_building_number = '7421' and v_row.organization_street_name = 'طريق الملك فهد'
    and v_row.organization_district = 'العليا' and v_row.organization_city = 'Riyadh' and v_row.organization_postal_code = '12333'
    and v_row.organization_address is null, 'get_access_request: the National address';

  -- The old 13-argument signature refuses: "Please refresh the page".
  perform pg_temp.expect_error(format('select public.submit_access_request(%L, %L, null, %L, %L, 10, null, %L, %L, %L, null, null, %L)',
    'NA Old', 'Request Person', 'na-old@test.invalid', '+966500000000', repeat('a', 64), 'info@old.test', 'Old Road', 'About.'),
    'P0001', 'refresh-required');
  perform pg_temp.as_owner();
  assert not exists (select 1 from public.access_requests r where r.organization = 'NA Old'), 'nothing stored by the old signature';

  -- ---------- accept_access_request copies the National address ----------
  begin
    -- The request just sent: the new organization gets the five.
    update public.access_requests set review_token_hash = repeat('c', 64) where id = v_id;
    perform pg_temp.act_as(null, 'service_role');
    perform public.accept_access_request(v_id, repeat('c', 64), '9c000000-0000-4000-8000-000000000003', 'unused');
    perform pg_temp.as_owner();
    select * into v_org from public.organizations o where o.access_request_id = v_id;
    assert v_org.building_number = '7421' and v_org.street_name = 'طريق الملك فهد' and v_org.district = 'العليا'
      and v_org.city = 'Riyadh' and v_org.postal_code = '12333' and v_org.address is null and v_org.maps_url is null,
      'accept: the National address copied';
    raise exception 'undo' using errcode = 'P0099';
  exception when sqlstate 'P0099' then null;
  end;
  begin
    -- A request sent before the change: the old address is copied as before, the five stay empty.
    insert into public.access_requests (id, organization, contact_name, email, phone, approx_users, review_token_hash, review_expires_at,
      organization_email, organization_address, organization_maps_url, organization_description)
    values ('9c000000-0000-4000-8000-0000000000a2', 'NA Older Pharma', 'Request Person', 'na-older@test.invalid', '+966500000000', 10,
      repeat('c', 64), now() + interval '1 day', 'info@older.test', 'Old Street 5, Jeddah', 'https://maps.google.com/?q=older', 'Older.');
    perform pg_temp.act_as(null, 'service_role');
    select * into v_row from public.get_access_request('9c000000-0000-4000-8000-0000000000a2', repeat('c', 64));
    assert v_row.organization_address = 'Old Street 5, Jeddah' and v_row.organization_building_number is null, 'an older request: its address';
    perform public.accept_access_request('9c000000-0000-4000-8000-0000000000a2', repeat('c', 64), '9c000000-0000-4000-8000-000000000004', 'unused');
    perform pg_temp.as_owner();
    select * into v_org from public.organizations o where o.access_request_id = '9c000000-0000-4000-8000-0000000000a2';
    assert v_org.address = 'Old Street 5, Jeddah' and v_org.maps_url = 'https://maps.google.com/?q=older', 'accept: the old address kept';
    assert v_org.building_number is null and v_org.street_name is null and v_org.district is null and v_org.city is null
      and v_org.postal_code is null, 'accept: no National address from an older request';
    raise exception 'undo' using errcode = 'P0099';
  exception when sqlstate 'P0099' then null;
  end;

  -- ---------- The Organization Profile ----------
  -- get_organization_profile: the old address and the (empty) National address.
  perform pg_temp.act_as(admin);
  v_profile := public.get_organization_profile();
  assert v_profile->>'address' = 'Old Road 1, Riyadh', 'the old address is read';
  assert v_profile ? 'buildingNumber' and v_profile ? 'streetName' and v_profile ? 'district' and v_profile ? 'city'
    and v_profile ? 'postalCode' and v_profile->>'buildingNumber' is null, 'the five keys, empty';

  -- Only the Super Admin saves.
  perform pg_temp.expect_error(pg_temp.save_sql('1234', 'Street', 'District', 'City', '12345'), '42501', 'super-admin-required');

  perform pg_temp.act_as(super);
  -- The location is one of two.
  perform pg_temp.expect_error(pg_temp.save_sql('1234', 'Street', 'District', 'City', '12345', null, null), '22023', 'location');
  perform pg_temp.expect_error(pg_temp.save_sql('1234', 'Street', 'District', 'City', '12345', null, 'National'), '22023', 'location');
  -- National address: each of the five is required at the next save, with its own hint.
  perform pg_temp.expect_error(pg_temp.save_sql(null, 'Street', 'District', 'City', '12345'), '22023', 'building-number');
  perform pg_temp.expect_error(pg_temp.save_sql('1234', null, 'District', 'City', '12345'), '22023', 'street-name');
  perform pg_temp.expect_error(pg_temp.save_sql('1234', 'Street', ' ', 'City', '12345'), '22023', 'district');
  perform pg_temp.expect_error(pg_temp.save_sql('1234', 'Street', 'District', repeat('c', 101), '12345'), '22023', 'city');
  perform pg_temp.expect_error(pg_temp.save_sql('1234', 'Street', 'District', 'City', '123'), '22023', 'postal-code');
  perform pg_temp.expect_error(pg_temp.save_sql('12', 'Street', 'District', 'City', '12345'), '22023', 'building-number');
  perform pg_temp.expect_error(pg_temp.save_sql('1234', 'Street', 'District', 'City', null, 'https://maps.google.com/?q=x'), '22023', 'postal-code');
  -- Google Maps link: required and checked.
  perform pg_temp.expect_error(pg_temp.save_sql('1234', 'Street', 'District', 'City', '12345', null, 'maps'), '22023', 'maps-url');
  perform pg_temp.expect_error(pg_temp.save_sql(null, null, null, null, null, 'https://example.com/maps', 'maps'), '22023', 'maps-url');
  -- Saved, with Arabic-Indic digits; a Google Maps link sent too is cleared (and isn't checked).
  execute pg_temp.save_sql('٣١٢٠', 'Olaya Street', 'Al Olaya', 'الرياض', '١٢٢١١', 'https://example.com/maps') into v_profile;
  assert v_profile->>'buildingNumber' = '3120' and v_profile->>'streetName' = 'Olaya Street' and v_profile->>'district' = 'Al Olaya'
    and v_profile->>'city' = 'الرياض' and v_profile->>'postalCode' = '12211' and v_profile->>'mapsUrl' is null, 'saved and returned';
  assert v_profile->>'address' = 'Old Road 1, Riyadh', 'the old address is never changed';
  perform pg_temp.as_owner();
  select * into v_org from public.organizations o where o.id = medcare;
  assert v_org.address = 'Old Road 1, Riyadh' and v_org.building_number = '3120' and v_org.postal_code = '12211', 'stored';
  select a.details into v_audit from public.organization_management_audit a
  where a.action = 'save-organization-profile' order by a.created_at desc, a.id desc limit 1;
  assert v_audit->'fields' ? 'buildingNumber' and v_audit->'fields' ? 'postalCode' and not (v_audit->'fields' ? 'address'),
    'the audit names the National address fields: ' || v_audit::text;

  -- Google Maps link chosen: the link is saved and the National address cleared, whatever was sent.
  begin
    perform pg_temp.act_as(super);
    execute pg_temp.save_sql('9999', 'Other Street', 'Other', 'Jeddah', '23333', ' https://www.google.com/maps/place/x ', 'maps') into v_profile;
    assert v_profile->>'mapsUrl' = 'https://www.google.com/maps/place/x' and v_profile->>'buildingNumber' is null
      and v_profile->>'streetName' is null and v_profile->>'district' is null and v_profile->>'city' is null
      and v_profile->>'postalCode' is null, 'maps: saved, the National address cleared';
    assert v_profile->>'address' = 'Old Road 1, Riyadh', 'maps: the old address is never changed';
    perform pg_temp.as_owner();
    select * into v_org from public.organizations o where o.id = medcare;
    assert v_org.maps_url = 'https://www.google.com/maps/place/x' and v_org.building_number is null and v_org.postal_code is null, 'maps: stored';
    select a.details into v_audit from public.organization_management_audit a
    where a.action = 'save-organization-profile' order by a.created_at desc, a.id desc limit 1;
    assert v_audit->'fields' ? 'mapsUrl' and v_audit->'fields' ? 'buildingNumber', 'maps: the audit names both: ' || v_audit::text;
    -- And back to the National address: the link is cleared.
    perform pg_temp.act_as(super);
    execute pg_temp.save_sql('3120', 'Olaya Street', 'Al Olaya', 'الرياض', '12211', 'https://www.google.com/maps/place/x') into v_profile;
    assert v_profile->>'mapsUrl' is null and v_profile->>'buildingNumber' = '3120', 'national again: the link cleared';
    raise exception 'undo' using errcode = 'P0099';
  exception when sqlstate 'P0099' then null;
  end;

  -- The old 6-argument signature refuses: "Please refresh the page".
  perform pg_temp.act_as(super);
  perform pg_temp.expect_error('select public.save_organization_profile(''NA Org'', ''org@na.test'', ''About.'', ''Road'', null, null)',
    'P0001', 'refresh-required');
  perform pg_temp.as_owner();
  select * into v_org from public.organizations o where o.id = medcare;
  assert v_org.address = 'Old Road 1, Riyadh' and v_org.building_number = '3120', 'nothing changed by the old signature';

  -- ---------- The columns: nullable (older rows stay valid), checked when given ----------
  perform pg_temp.expect_error('update public.organizations set building_number = ''12'' where id = ''' || medcare || '''', '23514');
  perform pg_temp.expect_error('update public.organizations set postal_code = ''١٢٢١١'' where id = ''' || medcare || '''', '23514');
  perform pg_temp.expect_error('update public.organizations set city = '' Riyadh'' where id = ''' || medcare || '''', '23514');
  perform pg_temp.expect_error('update public.access_requests set organization_postal_code = ''1'' where id = ''' || v_id || '''', '23514');
  update public.organizations set building_number = null, street_name = null, district = null, city = null, postal_code = null
  where id = medcare;
end;
$$;

rollback;
