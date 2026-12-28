-- Executable PostgreSQL isolation tests. Run ONLY as postgres in an authorized
-- empty disposable Supabase-compatible database AFTER all migrations, in order:
-- 202608130001, 202611170001, 202611170002, then the preview isolation migration.
-- All fixtures are synthetic and the whole script rolls back (also on disconnect
-- after an error). The provisioning hash below is computed in-database from a
-- synthetic token at runtime; no digest literal is stored in this repository.
begin;

create or replace function pg_temp.assert_ok(p_ok boolean, p_label text) returns void
language plpgsql as $$ begin
  if p_ok is distinct from true then raise exception 'assertion failed: %', p_label; end if;
end; $$;
create or replace function pg_temp.fixture() returns jsonb language sql as $$
  select '{"studentName":"Estudiante Sintetico","birthDate":"2014-02-28","primarySchool":"Escuela ficticia","targetSchool":"ambos","otherSchool":"Otra ficticia","guardianName":"Responsable Sintetico","relationship":"tutor","whatsapp":"5492615550101","email":"preview@example.invalid","locality":"Localidad ficticia","groups":["grupo-1","grupo-2"],"firstPreference":"grupo-1","scheduleNotes":"Horario ficticio","difficultSubjects":"Materia ficticia","pedagogicalNotes":"Nota ficticia","referralSource":"Referencia ficticia","acceptedProgram":true,"acceptedPrivacy":true,"website":""}'::jsonb;
$$;
-- Calls the preview RPC as the given role with request.headers set first.
-- SQL errors are encoded as {"_error": sqlstate} so callers can assert them.
create or replace function pg_temp.preview_as(
  p_role text, p_token text, p_key uuid, p_request text, p_student text, p_rate text,
  p_data jsonb default pg_temp.fixture()
) returns jsonb language plpgsql as $$
declare v_result jsonb; v_state text;
begin
  perform pg_catalog.set_config('request.headers',
    pg_catalog.jsonb_build_object('x-prereg-preview-token', p_token)::text, true);
  execute format('set local role %I', p_role);
  begin
    v_result := public.submit_preinscripcion_preview(p_key, p_request, p_student, p_rate, 2027, 2028, '1', '1', p_data);
  exception when others then
    get stacked diagnostics v_state = returned_sqlstate;
    reset role;
    return pg_catalog.jsonb_build_object('_error', v_state);
  end;
  reset role;
  return v_result;
end; $$;
create or replace function pg_temp.preview_state() returns jsonb language sql as $$
  select jsonb_build_object(
    'registrations', (select coalesce(jsonb_agg(to_jsonb(r) order by id), '[]'::jsonb) from prereg_private.preview_registrations r),
    'rates', (select coalesce(jsonb_agg(to_jsonb(w) order by rate_hash, window_day), '[]'::jsonb) from prereg_private.preview_rate_windows w),
    'groups', (select jsonb_agg(to_jsonb(c) order by course_year, group_id) from prereg_private.preview_cycle_groups c),
    'access', (select coalesce(jsonb_agg(to_jsonb(a) order by singleton), '[]'::jsonb) from prereg_private.preview_access a)
  );
$$;
create or replace function pg_temp.real_state() returns jsonb language sql as $$
  select jsonb_build_object(
    'registrations', (select coalesce(jsonb_agg(to_jsonb(r) order by id), '[]'::jsonb) from prereg_private.registrations r),
    'rates', (select coalesce(jsonb_agg(to_jsonb(w) order by rate_hash, window_day), '[]'::jsonb) from prereg_private.rate_windows w),
    'groups', (select jsonb_agg(to_jsonb(c) order by course_year, group_id) from prereg_private.cycle_groups c)
  );
$$;

-- Catalog: private tables, RLS, anon-only execution, no links to real objects.
do $$
declare r text; t text;
begin
  perform pg_temp.assert_ok(not exists(select 1 from prereg_private.preview_registrations)
    and not exists(select 1 from prereg_private.preview_rate_windows)
    and not exists(select 1 from prereg_private.registrations)
    and not exists(select 1 from prereg_private.rate_windows), 'requires empty isolated DB');
  foreach r in array array['anon', 'authenticated', 'service_role'] loop
    perform pg_temp.assert_ok(not has_schema_privilege(r, 'prereg_private', 'USAGE'), r || ' private schema denied');
    foreach t in array array['preview_registrations', 'preview_cycle_groups', 'preview_rate_windows', 'preview_access'] loop
      perform pg_temp.assert_ok(not has_table_privilege(r, 'prereg_private.' || t, 'SELECT,INSERT,UPDATE,DELETE,TRUNCATE'), r || ' preview table denied: ' || t);
      perform pg_temp.assert_ok((select relrowsecurity from pg_class where oid = ('prereg_private.' || t)::regclass), 'relrowsecurity: ' || t);
    end loop;
    perform pg_temp.assert_ok(has_function_privilege(r, 'public.submit_preinscripcion_preview(uuid,text,text,text,integer,integer,text,text,jsonb)', 'EXECUTE') = (r = 'anon'), r || ' preview RPC permission');
  end loop;
  perform pg_temp.assert_ok((select prosecdef and proconfig @> array['search_path=""'] from pg_proc
    where oid = 'public.submit_preinscripcion_preview(uuid,text,text,text,integer,integer,text,text,jsonb)'::regprocedure), 'definer with empty search path');
  perform pg_temp.assert_ok(not exists(select 1 from pg_policies where schemaname = 'prereg_private'), 'no API RLS policies');
  perform pg_temp.assert_ok(not exists(select 1 from pg_constraint con
    where con.contype = 'f' and con.conrelid in (
      'prereg_private.preview_registrations'::regclass, 'prereg_private.preview_cycle_groups'::regclass,
      'prereg_private.preview_rate_windows'::regclass, 'prereg_private.preview_access'::regclass)), 'no foreign keys from preview tables');
  perform pg_temp.assert_ok(not exists(select 1 from information_schema.columns
    where table_schema = 'prereg_private' and table_name = 'preview_registrations'
      and column_name in ('confirmed_group', 'confirmed_slot')), 'preview rows hold no allocation columns');
  perform pg_temp.assert_ok((select count(*) = 4 from prereg_private.preview_cycle_groups where course_year = 2027), 'preview groups seeded for 2027 only');
  perform pg_temp.assert_ok((select count(*) = 1 from prereg_private.preview_access where singleton)
    and (select token_hash is null from prereg_private.preview_access where singleton), 'singleton starts unprovisioned');
end; $$;

-- Fail closed before any provisioning: missing header, empty token, wrong
-- token, malformed headers JSON, and non-anon roles are all denied BEFORE the
-- mirrored validation, idempotency lookup, dedup and quota logic.
do $$
declare
  token text := 'synthetic-preview-token-for-tests-only';
  before_preview jsonb := pg_temp.preview_state();
  before_real jsonb := pg_temp.real_state();
  response jsonb; v_state text;
begin
  response := pg_temp.preview_as('anon', null, gen_random_uuid(), repeat('a',64), repeat('b',64), repeat('c',64));
  perform pg_temp.assert_ok(response->>'_error' = '42501', 'missing header denied unprovisioned');
  response := pg_temp.preview_as('anon', '', gen_random_uuid(), repeat('a',64), repeat('b',64), repeat('c',64));
  perform pg_temp.assert_ok(response->>'_error' = '42501', 'empty token denied');
  response := pg_temp.preview_as('anon', token, gen_random_uuid(), repeat('a',64), repeat('b',64), repeat('c',64));
  perform pg_temp.assert_ok(response->>'_error' = '42501', 'wrong token denied unprovisioned: no hash provisioned yet');
  response := pg_temp.preview_as('anon', 'wrong-token', gen_random_uuid(), repeat('a',64), repeat('b',64), repeat('c',64),
    pg_temp.fixture() || '{"acceptedPrivacy":false}'::jsonb);
  perform pg_temp.assert_ok(response->>'_error' = '42501', 'wrong token checked first, before invalid submission (23514)');
  response := pg_temp.preview_as('authenticated', token, gen_random_uuid(), repeat('a',64), repeat('b',64), repeat('c',64));
  perform pg_temp.assert_ok(response->>'_error' = '42501', 'authenticated denied even though anon lacks the right role');
  response := pg_temp.preview_as('service_role', token, gen_random_uuid(), repeat('a',64), repeat('b',64), repeat('c',64));
  perform pg_temp.assert_ok(response->>'_error' = '42501', 'service_role denied: preview RPC is anon-only by grant');

  perform pg_catalog.set_config('request.headers', 'not-json', true);
  set local role anon;
  begin
    perform public.submit_preinscripcion_preview(gen_random_uuid(), repeat('a',64), repeat('b',64), repeat('c',64), 2027, 2028, '1', '1', pg_temp.fixture());
    raise exception 'malformed headers accepted';
  exception when others then
    get stacked diagnostics v_state = returned_sqlstate;
  end;
  reset role;
  perform pg_temp.assert_ok(v_state = '42501', 'malformed request.headers denied');

  perform pg_temp.assert_ok(pg_temp.preview_state() = before_preview and pg_temp.real_state() = before_real,
    'all denied calls leave preview and real rows/counters unchanged');
end; $$;

-- Provision the synthetic digest in-database, then exercise the mirrored
-- outcome contract: created / replayed / conflict / duplicate / limited.
do $$
declare
  token text := 'synthetic-preview-token-for-tests-only';
  k uuid := gen_random_uuid();
  receipt jsonb; response jsonb; before jsonb;
  req1 text := repeat(md5('preview-request:1'), 2);
  stu1 text := repeat(md5('preview-student:1'), 2);
  stu2 text := repeat(md5('preview-student:2'), 2);
  rate1 text := repeat(md5('preview-contact:1'), 2);
begin
  update prereg_private.preview_access
    set token_hash = pg_catalog.encode(pg_catalog.sha256(pg_catalog.convert_to(token, 'UTF8')), 'hex')
    where singleton;
  perform pg_temp.assert_ok((select token_hash = pg_catalog.encode(pg_catalog.sha256(pg_catalog.convert_to(token, 'UTF8')), 'hex')
    and token_hash ~ '^[a-f0-9]{64}$' from prereg_private.preview_access where singleton), 'synthetic hash provisioned at runtime');

  before := pg_temp.preview_state();
  response := pg_temp.preview_as('anon', 'wrong-token', gen_random_uuid(), repeat('a',64), repeat('b',64), repeat('c',64));
  perform pg_temp.assert_ok(response->>'_error' = '42501', 'wrong token denied after provisioning');
  perform pg_temp.assert_ok(pg_temp.preview_state() = before, 'wrong token leaves preview rows and counters unchanged');

  response := pg_temp.preview_as('anon', token, gen_random_uuid(), repeat('a',64), repeat('b',64), rate1,
    pg_temp.fixture() || '{"acceptedPrivacy":false}'::jsonb);
  perform pg_temp.assert_ok(response->>'_error' = '23514', 'false consent rejected with the mirrored validation error');
  response := pg_temp.preview_as('anon', token, gen_random_uuid(), repeat('a',64), stu2, rate1,
    pg_temp.fixture() || jsonb_build_object('pedagogicalNotes', repeat('x', 1001)));
  perform pg_temp.assert_ok(response->>'_error' = '22001', 'overlong field rejected with the mirrored column error');
  perform pg_temp.assert_ok(pg_temp.preview_state() = before, 'invalid submissions leave preview rows and counters unchanged');

  receipt := pg_temp.preview_as('anon', token, k, req1, stu1, rate1);
  perform pg_temp.assert_ok(receipt->>'outcome' = 'created' and receipt->>'public_code' is not null
    and receipt = jsonb_build_object('outcome', 'created', 'public_code', receipt->>'public_code'), 'preview created receipt mirrors real shape');
  perform pg_temp.assert_ok((select is_test and status = 'recibida' and course_year = 2027 and entry_year = 2028
    and program_version = '1' and privacy_version = '1'
    and program_accepted_at = transaction_timestamp() and privacy_accepted_at = transaction_timestamp()
    from prereg_private.preview_registrations where idempotency_key = k), 'stored preview row is test-labelled with mirrored consent stamps');

  before := pg_temp.preview_state();
  response := pg_temp.preview_as('anon', token, k, req1, stu1, rate1);
  perform pg_temp.assert_ok(response = jsonb_build_object('outcome', 'replayed', 'public_code', receipt->>'public_code'), 'same-key replay returns same preview receipt');
  response := pg_temp.preview_as('anon', token, k, repeat('e',64), stu1, rate1);
  perform pg_temp.assert_ok(response = '{"outcome":"conflict"}'::jsonb, 'changed key payload conflicts');
  response := pg_temp.preview_as('anon', token, gen_random_uuid(), req1, stu1, repeat(md5('preview-contact:9'), 2));
  perform pg_temp.assert_ok(response = '{"outcome":"duplicate"}'::jsonb, 'different-key same student duplicates inside preview only');
  perform pg_temp.assert_ok(pg_temp.preview_state() = before, 'replay/conflict/duplicate leave preview rows and counters unchanged');
end; $$;

-- Same student and same rate hash in the real tables must not interfere:
-- dedup, idempotency and quotas are fully separate in both directions.
do $$
declare
  token text := 'synthetic-preview-token-for-tests-only';
  same_student text := repeat(md5('same-student'), 2);
  same_request text := repeat(md5('same-request'), 2);
  shared_rate text := repeat(md5('shared-contact'), 2);
  real_before jsonb; preview_before jsonb; response jsonb; n integer;
begin
  response := public.submit_preinscripcion(gen_random_uuid(), same_request, same_student, shared_rate, 2027, 2028, '1', '1', pg_temp.fixture());
  perform pg_temp.assert_ok(response->>'outcome' = 'created', 'synthetic real fixture created');
  real_before := pg_temp.real_state();

  response := pg_temp.preview_as('anon', token, gen_random_uuid(), same_request, same_student, shared_rate);
  perform pg_temp.assert_ok(response->>'outcome' = 'created', 'same student accepted in preview despite real row');
  perform pg_temp.assert_ok(pg_temp.real_state() = real_before, 'real state unchanged after preview same-student creation');
  perform pg_temp.assert_ok((select submissions = 1 from prereg_private.preview_rate_windows where rate_hash = shared_rate)
    and (select submissions = 1 from prereg_private.rate_windows where rate_hash = shared_rate), 'preview counters independent from real counter for same rate hash');

  preview_before := pg_temp.preview_state();
  response := pg_temp.preview_as('anon', token, gen_random_uuid(), same_request, same_student, shared_rate);
  perform pg_temp.assert_ok(response = '{"outcome":"duplicate"}'::jsonb, 'preview dedup still applies inside preview: same student');
  response := public.submit_preinscripcion(gen_random_uuid(), same_request, same_student, repeat(md5('real-contact:9'), 2), 2027, 2028, '1', '1', pg_temp.fixture());
  perform pg_temp.assert_ok(response = '{"outcome":"duplicate"}'::jsonb, 'real dedup still applies inside real: preview row did not create or block it');
  perform pg_temp.assert_ok(pg_temp.preview_state() = preview_before and pg_temp.real_state() = real_before,
    'cross duplicates leave both stores unchanged');

  for n in 1..4 loop
    response := pg_temp.preview_as('anon', token, gen_random_uuid(), repeat(md5('quota-request:' || n), 2),
      repeat(md5('quota-student:' || n), 2), shared_rate);
    perform pg_temp.assert_ok(response->>'outcome' = 'created', 'preview quota creation ' || n);
  end loop;
  preview_before := pg_temp.preview_state();
  response := pg_temp.preview_as('anon', token, gen_random_uuid(), repeat('f',64), repeat(md5('quota-student:overflow'), 2), shared_rate);
  perform pg_temp.assert_ok(response = '{"outcome":"limited"}'::jsonb, 'sixth preview submission per contact/day is limited');
  perform pg_temp.assert_ok(pg_temp.preview_state() = preview_before, 'limited preview call leaves preview rows and counters unchanged');
  perform pg_temp.assert_ok((select submissions = 5 from prereg_private.preview_rate_windows where rate_hash = shared_rate)
    and (select submissions = 1 from prereg_private.rate_windows where rate_hash = shared_rate), 'preview counters capped without touching real counter');

  response := public.submit_preinscripcion(gen_random_uuid(), repeat('9',64), repeat(md5('real-after-preview-limit'), 2), shared_rate, 2027, 2028, '1', '1', pg_temp.fixture());
  perform pg_temp.assert_ok(response->>'outcome' = 'created', 'real submission still accepted under same rate hash after preview limit');
  perform pg_temp.assert_ok(pg_temp.preview_state() = preview_before, 'real creation leaves preview state unchanged: real state unchanged by preview');
end; $$;

-- is_test and shape locks, then revocation and rotation of the preview token.
do $$
declare
  token text := 'synthetic-preview-token-for-tests-only';
  rotated text := 'synthetic-preview-token-rotated-for-tests-only';
  response jsonb; v_state text; before jsonb; preview_id uuid;
begin
  select id into strict preview_id from prereg_private.preview_registrations order by created_at, id limit 1;

  begin
    insert into prereg_private.preview_registrations (
      idempotency_key, request_hash, student_hash, course_year, entry_year, student_name, birth_date,
      primary_school, target_school, guardian_name, relationship, whatsapp, email, groups,
      program_version, privacy_version, status, is_test
    ) values (gen_random_uuid(), repeat('a',64), repeat(md5('direct-false'), 2), 2027, 2028, 'Directo Ficticio',
      '2014-01-01', 'Ficticia', 'etec', 'Responsable Ficticio', 'tutor', '5492615550101',
      'direct@example.invalid', array['grupo-1'], '1', '1', 'recibida', false);
    raise exception 'direct is_test=false insert accepted';
  exception when check_violation then null; end;

  begin
    insert into prereg_private.preview_registrations (
      idempotency_key, request_hash, student_hash, course_year, entry_year, student_name, birth_date,
      primary_school, target_school, guardian_name, relationship, whatsapp, email, groups,
      program_version, privacy_version, status, is_test
    ) values (gen_random_uuid(), repeat('a',64), repeat(md5('direct-bad-group'), 2), 2027, 2028, 'Directo Ficticio',
      '2014-01-01', 'Ficticia', 'etec', 'Responsable Ficticio', 'tutor', '5492615550101',
      'direct@example.invalid', array['grupo-9'], '1', '1', 'recibida', true);
    raise exception 'direct insert with unknown preview group accepted';
  exception when check_violation then null; end;

  insert into prereg_private.preview_registrations (
    idempotency_key, request_hash, student_hash, course_year, entry_year, student_name, birth_date,
    primary_school, target_school, guardian_name, relationship, whatsapp, email, groups, first_preference,
    program_version, privacy_version, status, is_test
  ) values (gen_random_uuid(), repeat('a',64), repeat(md5('direct-valid'), 2), 2027, 2028, 'Directo Ficticio',
    '2014-01-01', 'Ficticia', 'etec', 'Responsable Ficticio', 'tutor', '5492615550101',
    'direct@example.invalid', array['grupo-1'], 'grupo-1', '1', '1', 'recibida', true);
  perform pg_temp.assert_ok((select is_test from prereg_private.preview_registrations
    where student_hash = repeat(md5('direct-valid'), 2)), 'direct owner insert stores is_test=true');

  -- Operator cleanup: the owner may update/delete preview rows and edit
  -- preview groups; the is_test check still cannot be cleared by an update.
  update prereg_private.preview_registrations set schedule_notes = 'Limpiada' where id = preview_id;
  perform pg_temp.assert_ok((select schedule_notes = 'Limpiada' from prereg_private.preview_registrations
    where id = preview_id), 'operator cleanup: owner update of preview row allowed');
  begin
    update prereg_private.preview_registrations set is_test = false where id = preview_id;
    raise exception 'is_test cleared by owner update';
  exception when check_violation then null; end;
  perform pg_temp.assert_ok((select is_test from prereg_private.preview_registrations
    where id = preview_id), 'operator cleanup cannot clear is_test');
  delete from prereg_private.preview_registrations where id = preview_id;
  perform pg_temp.assert_ok(not exists(select 1 from prereg_private.preview_registrations
    where id = preview_id), 'operator cleanup: owner delete of preview row allowed');
  delete from prereg_private.preview_registrations where student_hash = repeat(md5('direct-valid'), 2);
  perform pg_temp.assert_ok(not exists(select 1 from prereg_private.preview_registrations
    where student_hash = repeat(md5('direct-valid'), 2)), 'operator cleanup: owner delete of direct row allowed');
  update prereg_private.preview_cycle_groups set capacity = 7 where course_year = 2027 and group_id = 'grupo-1';
  perform pg_temp.assert_ok((select capacity = 7 from prereg_private.preview_cycle_groups
    where course_year = 2027 and group_id = 'grupo-1'), 'operator cleanup: owner update of preview group allowed');

  before := pg_temp.preview_state();
  begin
    update prereg_private.preview_access set singleton = false where singleton;
    raise exception 'singleton flip accepted';
  exception when check_violation then null; end;
  begin
    insert into prereg_private.preview_access (singleton, token_hash) values (true, null);
    raise exception 'second singleton row accepted';
  exception when unique_violation then null; end;
  begin
    delete from prereg_private.preview_access where singleton;
    raise exception 'singleton delete accepted';
  exception when check_violation then null; end;
  perform pg_temp.assert_ok(pg_temp.preview_state() = before, 'singleton unchanged after rejected writes');
  perform pg_temp.assert_ok((select count(*) = 1 from prereg_private.preview_access where singleton), 'singleton row still present after lock probes');

  update prereg_private.preview_access set token_hash = null where singleton;
  before := pg_temp.preview_state();
  response := pg_temp.preview_as('anon', token, gen_random_uuid(), repeat('a',64), repeat(md5('after-revoke'), 2), repeat('c',64));
  perform pg_temp.assert_ok(response->>'_error' = '42501', 'revoked token denied: hash cleared');
  perform pg_temp.assert_ok(pg_temp.preview_state() = before, 'revoked call leaves preview state unchanged');

  update prereg_private.preview_access
    set token_hash = pg_catalog.encode(pg_catalog.sha256(pg_catalog.convert_to(rotated, 'UTF8')), 'hex')
    where singleton;
  response := pg_temp.preview_as('anon', token, gen_random_uuid(), repeat('a',64), repeat(md5('after-revoke'), 2), repeat('c',64));
  perform pg_temp.assert_ok(response->>'_error' = '42501', 'old token denied after rotation');
  response := pg_temp.preview_as('anon', rotated, gen_random_uuid(), repeat('a',64), repeat(md5('after-rotation'), 2), repeat('c',64));
  perform pg_temp.assert_ok(response->>'outcome' = 'created', 'rotated token accepted');

  perform pg_temp.assert_ok(not exists(select 1 from prereg_private.preview_registrations where is_test is distinct from true),
    'every preview row is_test=true');
  perform pg_temp.assert_ok((select count(*) = 2 from prereg_private.registrations)
    and (select count(*) = 1 and sum(submissions) = 2 from prereg_private.rate_windows), 'real fixtures isolated to their two synthetic creations');
end; $$;

rollback;
