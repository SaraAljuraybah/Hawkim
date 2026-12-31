-- Tests for 20261206140000_google_maps_link.sql: the Google Maps field of the Organization Profile
-- (save_organization_profile) and of Request Hawkim (submit_access_request) takes only a Google Maps link.
-- Only for a disposable LOCAL database with every migration applied; never the shared project. Everything is
-- rolled back. Uses its own organization (from Request Hawkim); MedCare is not touched.
begin;
set local plpgsql.check_asserts = on;

create function pg_temp.expect_error(p_sql text, p_state text, p_hint text default null) returns void
language plpgsql as $$
declare v_state text; v_hint text;
begin
  begin
    execute p_sql;
  exception when others then
    get stacked diagnostics v_state = returned_sqlstate, v_hint = pg_exception_hint;
    assert v_state = p_state, format('Expected %s from %s, got %s (%s)', p_state, p_sql, v_state, sqlerrm);
    assert p_hint is null or v_hint = p_hint, format('Expected hint %s from %s, got %s', p_hint, p_sql, v_hint);
    return;
  end;
  assert false, 'Expected ' || p_state || ' from ' || p_sql;
end;
$$;
create function pg_temp.act_as(p_user uuid, p_role text default 'authenticated') returns void
language plpgsql as $$
begin
  perform set_config('role', p_role, true);
  perform set_config('request.jwt.claim.sub', coalesce(p_user::text, ''), true);
end;
$$;
create function pg_temp.save_sql(p_maps_url text) returns text language sql as $$
  select format('select public.save_organization_profile(%L, %L, %L, %L, %L, %L, %L, %L, %L, %L, %L)',
    'GM Pharma', 'info@gm.test', 'Makes medicines.', 'maps', '1234', 'King Fahd Road', 'Al Olaya', 'Riyadh', '12345', p_maps_url, 'https://gm.test');
$$;
create function pg_temp.submit_sql(p_organization text, p_maps_url text) returns text language sql as $$
  select format('select public.submit_access_request(%L, %L, null, %L, %L, 10, null, %L, %L, %L, %L, %L, %L, %L, %L, %L, null, %L)',
    p_organization, 'Request Person', lower(replace(p_organization, ' ', '-')) || '@test.invalid', '+966500000000', repeat('a', 64),
    'info@organization.test', 'maps', '1234', 'King Fahd Road', 'Al Olaya', 'Riyadh', '12345', p_maps_url, 'A test organization.');
$$;
grant execute on function pg_temp.expect_error(text, text, text), pg_temp.act_as(uuid, text), pg_temp.save_sql(text),
  pg_temp.submit_sql(text, text) to public;

-- An organization with its Super Admin.
insert into public.access_requests (id, organization, contact_name, email, phone, approx_users, review_token_hash, review_expires_at, created_at)
values ('9b100000-0000-4000-8000-0000000000a1', 'GM Pharma', 'GM Super', 'gm-super@test.invalid', '+966500000041', 10, repeat('a', 64), now() + interval '1 day', '2026-11-01 10:00+00');
insert into auth.users (id, email, aud, role) values ('9b100000-0000-4000-8000-000000000001', 'gm-super@test.invalid', 'authenticated', 'authenticated');
select pg_temp.act_as(null, 'service_role');
select public.accept_access_request('9b100000-0000-4000-8000-0000000000a1', repeat('a', 64), '9b100000-0000-4000-8000-000000000001', null);
reset role;

do $$
declare
  link text;
  v_profile jsonb;
begin
  -- ---------- The rule ----------
  foreach link in array array[
    'https://www.google.com/maps', 'https://google.com/maps?q=riyadh', 'https://www.google.com/maps/place/Riyadh',
    'https://www.google.com.sa/maps/@24.7,46.6,12z', 'https://google.sa/maps', 'https://www.google.co.uk/maps/place/London',
    'https://maps.google.com', 'https://maps.google.com/?q=riyadh', 'https://maps.app.goo.gl/AbC123',
    'https://goo.gl/maps/AbC123', 'HTTPS://WWW.GOOGLE.COM/MAPS'
  ] loop
    assert public.is_google_maps_link(link), 'a Google Maps link: ' || link;
  end loop;
  foreach link in array array[
    'https://www.youtube.com/watch?v=abc', 'https://www.google.com/search?q=maps', 'https://www.google.com/mapsfake',
    'https://google.com.evil.example/maps', 'https://evil.example/google.com/maps', 'https://maps.google.com.evil.example',
    'https://maps.app.goo.gl/', 'https://goo.gl/abc', 'https://maps.apple.com/?q=riyadh', 'http://www.google.com/maps',
    'https://www.google.com/maps/place/Riyadh Pharma', 'www.google.com/maps', ''
  ] loop
    assert not public.is_google_maps_link(link), 'not a Google Maps link: ' || link;
  end loop;
  assert not public.is_google_maps_link(null), 'null is not a link';

  -- ---------- Edit Organization (the Super Admin) ----------
  perform pg_temp.act_as('9b100000-0000-4000-8000-000000000001');
  perform pg_temp.expect_error(pg_temp.save_sql('https://www.youtube.com/watch?v=abc'), '22023', 'maps-url');
  perform pg_temp.expect_error(pg_temp.save_sql('https://example.com/maps'), '22023', 'maps-url');
  assert (select o.maps_url is distinct from 'https://www.youtube.com/watch?v=abc' from public.organizations o
          where o.super_admin_id = '9b100000-0000-4000-8000-000000000001'), 'not saved';
  v_profile := public.save_organization_profile('GM Pharma', 'info@gm.test', 'Makes medicines.', 'maps', '1234', 'King Fahd Road', 'Al Olaya',
    'Riyadh', '12345', ' https://maps.app.goo.gl/AbC123 ', 'https://gm.test');
  assert v_profile->>'mapsUrl' = 'https://maps.app.goo.gl/AbC123', 'a Google Maps link is saved';
  -- The website keeps its own rule: any https:// link.
  v_profile := public.save_organization_profile('GM Pharma', 'info@gm.test', 'Makes medicines.', 'maps', '1234', 'King Fahd Road', 'Al Olaya',
    'Riyadh', '12345', 'https://www.google.com.sa/maps/place/Riyadh', 'https://www.youtube.com/@gm');
  assert v_profile->>'website' = 'https://www.youtube.com/@gm', 'website unchanged rule';

  -- ---------- Request Hawkim ----------
  perform pg_temp.act_as(null, 'service_role');
  perform pg_temp.expect_error(pg_temp.submit_sql('GM Request One', 'https://www.youtube.com/watch?v=abc'), 'P0001', 'organization-maps-url');
  assert not exists (select 1 from public.access_requests where organization = 'GM Request One'), 'nothing stored';
  execute pg_temp.submit_sql('GM Request Two', 'https://goo.gl/maps/AbC123');
  assert (select organization_maps_url = 'https://goo.gl/maps/AbC123' from public.access_requests where organization = 'GM Request Two'), 'stored';
end;
$$;

rollback;
