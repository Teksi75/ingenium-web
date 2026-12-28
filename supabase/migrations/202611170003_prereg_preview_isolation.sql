-- Forward migration only; run as postgres in an authorized isolated DB first.
-- Additive preview isolation: separate test-labelled tables, dedup, counters
-- and receipt keys. No existing object is changed and no preview row can ever
-- hold a real allocation. prereg_private MUST NOT be in Data API schemas.
begin;

create table prereg_private.preview_cycle_groups (
  course_year integer not null check (course_year between 2000 and 2200),
  group_id varchar(16) not null check (group_id in ('grupo-1', 'grupo-2', 'grupo-3', 'grupo-4')),
  capacity smallint not null check (capacity between 1 and 8),
  primary key (course_year, group_id)
);
insert into prereg_private.preview_cycle_groups (course_year, group_id, capacity)
select 2027, 'grupo-' || n, 8 from pg_catalog.generate_series(1, 4) n;

create table prereg_private.preview_registrations (
  id uuid primary key default pg_catalog.gen_random_uuid(),
  public_code uuid not null default pg_catalog.gen_random_uuid() unique,
  idempotency_key uuid not null unique,
  request_hash varchar(64) not null check (request_hash ~ '^[a-f0-9]{64}$'),
  student_hash varchar(64) not null check (student_hash ~ '^[a-f0-9]{64}$'),
  course_year integer not null check (course_year between 2000 and 2200),
  entry_year integer not null check (entry_year = course_year + 1),
  student_name varchar(160) not null check (length(btrim(student_name)) > 0),
  birth_date date not null check (birth_date < current_date and birth_date >= date '0001-01-01'),
  primary_school varchar(160) not null check (length(btrim(primary_school)) > 0),
  grade varchar(20) not null default 'séptimo grado' check (grade = 'séptimo grado'),
  target_school varchar(8) not null check (target_school in ('uncuyo', 'etec', 'ambos')),
  other_school varchar(160) not null default '',
  guardian_name varchar(160) not null check (length(btrim(guardian_name)) > 0),
  relationship varchar(8) not null check (relationship in ('madre', 'padre', 'tutor', 'otro')),
  whatsapp varchar(15) not null check (whatsapp ~ '^[0-9]{10,15}$'),
  email varchar(254) not null check (email = lower(btrim(email)) and email ~ '^[^[:space:]@]+@[^[:space:]@.]+([.][^[:space:]@.]+)+$'),
  locality varchar(160) not null default '',
  groups varchar(16)[] not null check (cardinality(groups) between 1 and 4),
  first_preference varchar(16),
  schedule_notes varchar(1000) not null default '',
  difficult_subjects varchar(1000) not null default '',
  pedagogical_notes varchar(1000) not null default '',
  referral_source varchar(160) not null default '',
  status varchar(20) not null default 'recibida' check (status = 'recibida'),
  is_test boolean not null default true check (is_test = true),
  program_version varchar(40) not null check (length(program_version) > 0),
  privacy_version varchar(40) not null check (length(privacy_version) > 0),
  program_accepted_at timestamptz not null default pg_catalog.transaction_timestamp(),
  privacy_accepted_at timestamptz not null default pg_catalog.transaction_timestamp(),
  created_at timestamptz not null default pg_catalog.transaction_timestamp(),
  updated_at timestamptz not null default pg_catalog.transaction_timestamp(),
  constraint preview_registrations_course_year_student_hash_key unique (course_year, student_hash),
  check (first_preference is null or first_preference = any(groups))
);
create index preview_registrations_cycle on prereg_private.preview_registrations (course_year);
create index preview_registrations_target_school on prereg_private.preview_registrations (course_year, target_school);
create index preview_registrations_status on prereg_private.preview_registrations (course_year, status);
create index preview_registrations_created_at on prereg_private.preview_registrations (created_at);
create index preview_registrations_groups on prereg_private.preview_registrations using gin (groups);

create table prereg_private.preview_rate_windows (
  rate_hash varchar(64) not null check (rate_hash ~ '^[a-f0-9]{64}$'),
  window_day date not null,
  submissions smallint not null check (submissions between 1 and 5),
  primary key (rate_hash, window_day)
);
create index preview_rate_windows_expiry on prereg_private.preview_rate_windows (window_day);

-- Locked singleton holding only the SHA-256 digest of the preview token.
-- token_hash stays NULL until an operator provisions a digest out of band,
-- and a NULL digest denies every call. The raw token is never stored here.
create table prereg_private.preview_access (
  singleton boolean primary key default true check (singleton),
  token_hash varchar(64) check (token_hash ~ '^[a-f0-9]{64}$'),
  updated_at timestamptz not null default pg_catalog.clock_timestamp()
);
insert into prereg_private.preview_access (singleton, token_hash) values (true, null);

alter table prereg_private.preview_cycle_groups enable row level security;
alter table prereg_private.preview_registrations enable row level security;
alter table prereg_private.preview_rate_windows enable row level security;
alter table prereg_private.preview_access enable row level security;
revoke all on table prereg_private.preview_cycle_groups, prereg_private.preview_registrations, prereg_private.preview_rate_windows, prereg_private.preview_access from public, anon, authenticated, service_role;
-- No RLS policies: no client can read/write; owner-only operator access.

create function prereg_private.guard_preview_registration() returns trigger
language plpgsql set search_path = '' as $$
begin
  if new.is_test is distinct from true then
    raise exception 'preview rows must be test rows' using errcode = '23514';
  end if;
  if new.status is distinct from 'recibida' then
    raise exception 'preview rows are always received test rows' using errcode = '23514';
  end if;
  new.created_at := pg_catalog.transaction_timestamp();
  new.program_accepted_at := new.created_at;
  new.privacy_accepted_at := new.created_at;
  new.updated_at := pg_catalog.clock_timestamp();
  if pg_catalog.array_ndims(new.groups) is distinct from 1
    or pg_catalog.array_position(new.groups, null) is not null
    or (select count(distinct g) from pg_catalog.unnest(new.groups) g) <> pg_catalog.cardinality(new.groups)
    or exists (select 1 from pg_catalog.unnest(new.groups) g where not exists (
      select 1 from prereg_private.preview_cycle_groups c where c.course_year = new.course_year and c.group_id = g
    )) then
    raise exception 'invalid compatible groups for cycle' using errcode = '23514';
  end if;
  return new;
end;
$$;
create trigger guard_preview_registration before insert on prereg_private.preview_registrations
for each row execute function prereg_private.guard_preview_registration();

create function prereg_private.guard_preview_access() returns trigger
language plpgsql set search_path = '' as $$
begin
  if tg_op = 'UPDATE' then
    if new.singleton is distinct from old.singleton then
      raise exception 'preview access singleton is locked' using errcode = '23514';
    end if;
    new.updated_at := pg_catalog.clock_timestamp();
    return new;
  end if;
  raise exception 'preview access singleton is locked' using errcode = '23514';
end;
$$;
create trigger guard_preview_access before update or delete on prereg_private.preview_access
for each row execute function prereg_private.guard_preview_access();
create trigger guard_preview_access_truncate before truncate on prereg_private.preview_access
for each statement execute function prereg_private.guard_preview_access();

-- The only exposed preview entry point. Execution is granted to anon alone
-- (the publishable API key); that key is public by design, so the mandatory
-- server-only header checked FIRST is what opens this endpoint. The token is
-- compared only as SHA-256 hex against the locked singleton digest, before
-- validation, idempotency lookup, dedup or quota work, and every failure
-- (absent headers, malformed JSON, missing/empty/overlong/wrong token, or no
-- digest provisioned) fails closed with 42501 and records nothing.
create function public.submit_preinscripcion_preview(
  p_key uuid, p_request_hash text, p_student_hash text, p_rate_hash text,
  p_course_year integer, p_entry_year integer, p_program_version text,
  p_privacy_version text, p_data jsonb
) returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  v_existing prereg_private.preview_registrations%rowtype;
  v_public_code uuid;
  v_counter smallint;
  v_day date := (pg_catalog.transaction_timestamp() at time zone 'UTC')::date;
  v_headers jsonb;
  v_token text;
  v_stored_hash text;
begin
  begin
    v_headers := pg_catalog.current_setting('request.headers', true)::jsonb;
  exception when others then
    raise exception 'preview access denied' using errcode = '42501';
  end;
  if v_headers is null or pg_catalog.jsonb_typeof(v_headers) <> 'object' then
    raise exception 'preview access denied' using errcode = '42501';
  end if;
  select e.value into v_token from pg_catalog.jsonb_each_text(v_headers) e
    where pg_catalog.lower(e.key) = 'x-prereg-preview-token' limit 1;
  if v_token is null or v_token = '' or pg_catalog.length(v_token) > 512 then
    raise exception 'preview access denied' using errcode = '42501';
  end if;
  select a.token_hash into v_stored_hash from prereg_private.preview_access a where a.singleton;
  if v_stored_hash is null or pg_catalog.encode(pg_catalog.sha256(pg_catalog.convert_to(v_token, 'UTF8')), 'hex') <> v_stored_hash then
    raise exception 'preview access denied' using errcode = '42501';
  end if;
  if p_key is null or p_request_hash is null or p_request_hash !~ '^[a-f0-9]{64}$'
    or p_student_hash is null or p_student_hash !~ '^[a-f0-9]{64}$'
    or p_rate_hash is null or p_rate_hash !~ '^[a-f0-9]{64}$'
    or p_data is null or pg_catalog.jsonb_typeof(p_data) <> 'object'
    or p_data->'acceptedProgram' is distinct from 'true'::jsonb
    or p_data->'acceptedPrivacy' is distinct from 'true'::jsonb
    or p_data->>'website' is distinct from '' then
    raise exception 'invalid submission' using errcode = '23514';
  end if;
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('prereg-preview:key:' || p_key::text, 0));
  select * into v_existing from prereg_private.preview_registrations where idempotency_key = p_key;
  if found then
    if v_existing.request_hash = p_request_hash then
      return pg_catalog.jsonb_build_object('outcome', 'replayed', 'public_code', v_existing.public_code);
    end if;
    return pg_catalog.jsonb_build_object('outcome', 'conflict');
  end if;
  if exists (select 1 from prereg_private.preview_registrations where course_year = p_course_year and student_hash = p_student_hash) then
    return pg_catalog.jsonb_build_object('outcome', 'duplicate');
  end if;
  begin
    insert into prereg_private.preview_rate_windows (rate_hash, window_day, submissions) values (p_rate_hash, v_day, 1)
      on conflict (rate_hash, window_day) do update set submissions = prereg_private.preview_rate_windows.submissions + 1
      where prereg_private.preview_rate_windows.submissions < 5 returning submissions into v_counter;
    if not found then return pg_catalog.jsonb_build_object('outcome', 'limited'); end if;
    insert into prereg_private.preview_registrations (
      idempotency_key, request_hash, student_hash, course_year, entry_year,
      student_name, birth_date, primary_school, target_school, other_school,
      guardian_name, relationship, whatsapp, email, locality, groups, first_preference,
      schedule_notes, difficult_subjects, pedagogical_notes, referral_source,
      program_version, privacy_version, status, is_test
    ) values (
      p_key, p_request_hash, p_student_hash, p_course_year, p_entry_year,
      p_data->>'studentName', (p_data->>'birthDate')::date, p_data->>'primarySchool', p_data->>'targetSchool', coalesce(p_data->>'otherSchool', ''),
      p_data->>'guardianName', p_data->>'relationship', p_data->>'whatsapp', p_data->>'email', coalesce(p_data->>'locality', ''),
      array(select pg_catalog.jsonb_array_elements_text(p_data->'groups'))::varchar(16)[], p_data->>'firstPreference',
      coalesce(p_data->>'scheduleNotes', ''), coalesce(p_data->>'difficultSubjects', ''), coalesce(p_data->>'pedagogicalNotes', ''), coalesce(p_data->>'referralSource', ''),
      p_program_version, p_privacy_version, 'recibida', true
    ) returning public_code into v_public_code;
    delete from prereg_private.preview_rate_windows w using (
      select rate_hash, window_day from prereg_private.preview_rate_windows where window_day < v_day - 2
        order by window_day for update skip locked limit 100
    ) expired where w.rate_hash = expired.rate_hash and w.window_day = expired.window_day;
    return pg_catalog.jsonb_build_object('outcome', 'created', 'public_code', v_public_code);
  exception when unique_violation then
    return pg_catalog.jsonb_build_object('outcome', 'duplicate');
  end;
end;
$$;
revoke all on function public.submit_preinscripcion_preview(uuid, text, text, text, integer, integer, text, text, jsonb) from public, anon, authenticated, service_role;
grant execute on function public.submit_preinscripcion_preview(uuid, text, text, text, integer, integer, text, text, jsonb) to anon;
revoke all on function prereg_private.guard_preview_registration(), prereg_private.guard_preview_access() from public, anon, authenticated, service_role;

commit;
