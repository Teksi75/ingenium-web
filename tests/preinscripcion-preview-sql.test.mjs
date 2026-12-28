import assert from "node:assert/strict";
import fs from "node:fs";
import { test } from "node:test";

// STRUCTURAL only for Node: these checks do not execute PostgreSQL. The
// executable engine script is supabase/tests/prereg_preview_isolation.sql.
// Missing implementation files are ordinary test failures, never import crashes.
const load = path => fs.existsSync(path) ? fs.readFileSync(path, "utf8") : "";
const migrationPath = "supabase/migrations/202611170003_prereg_preview_isolation.sql";
const sql = load(migrationPath);
const engine = load("supabase/tests/prereg_preview_isolation.sql");
const docs = load("docs/preinscripciones-preview-sql.md");
const realCurrent = load("supabase/migrations/202611170001_prereg_cancelled_resubmission.sql");
const previewSignature = "public.submit_preinscripcion_preview(uuid, text, text, text, integer, integer, text, text, jsonb)";
const previewBody = sql.match(/create function public\.submit_preinscripcion_preview\([\s\S]*?\n\$\$;/)?.[0] ?? "";
const argsOf = (source, name) => source.match(new RegExp(`${name}\\(([\\s\\S]*?)\\) returns jsonb`))?.[1].replace(/\s+/g, " ").trim() ?? "";

test("STRUCTURAL: preview RPC mirrors the current real signature and outcome contract", () => {
  assert.equal(argsOf(previewBody, "submit_preinscripcion_preview"), argsOf(realCurrent, "submit_preinscripcion"));
  assert.match(previewBody, /returns jsonb language plpgsql security definer\s+set search_path = ''/);
  for (const outcome of ["created", "replayed", "conflict", "duplicate", "limited"]) {
    assert.ok(previewBody.includes(`'outcome', '${outcome}'`), outcome);
  }
  assert.match(previewBody, /'outcome', 'created', 'public_code', v_public_code/);
  assert.match(previewBody, /'outcome', 'replayed', 'public_code', v_existing\.public_code/);
  assert.doesNotMatch(previewBody, /'outcome', '(?:conflict|duplicate|limited)', 'public_code'/);
  assert.match(previewBody, /exception when unique_violation then/);
});

test("STRUCTURAL: preview validation mirrors the real invalid-submission gate", () => {
  for (const marker of [
    "p_key is null",
    "p_request_hash !~ '^[a-f0-9]{64}$'",
    "p_student_hash !~ '^[a-f0-9]{64}$'",
    "p_rate_hash !~ '^[a-f0-9]{64}$'",
    "pg_catalog.jsonb_typeof(p_data) <> 'object'",
    "p_data->'acceptedProgram' is distinct from 'true'::jsonb",
    "p_data->'acceptedPrivacy' is distinct from 'true'::jsonb",
    "p_data->>'website' is distinct from ''",
    "raise exception 'invalid submission' using errcode = '23514'",
  ]) assert.ok(previewBody.includes(marker), marker);
});

test("STRUCTURAL: token gate is FIRST, fails closed, and compares SHA-256 against the private singleton", () => {
  const deniedAt = previewBody.indexOf("preview access denied");
  assert.ok(deniedAt > -1, "denied raise required");
  assert.ok(deniedAt < previewBody.indexOf("invalid submission"), "token gate must precede validation");
  assert.ok(deniedAt < previewBody.indexOf("pg_advisory_xact_lock"), "token gate must precede idempotency");
  assert.ok(deniedAt < previewBody.indexOf("where idempotency_key = p_key"), "token gate must precede any lookup");
  assert.ok(previewBody.includes("current_setting('request.headers', true)"), "headers come from request.headers");
  assert.ok(previewBody.includes("x-prereg-preview-token"), "mandatory header name");
  assert.match(previewBody, /lower\(e\.key\) = 'x-prereg-preview-token'/);
  assert.match(previewBody, /v_token is null or v_token = ''/);
  assert.match(previewBody, /select a\.token_hash into v_stored_hash from prereg_private\.preview_access a where a\.singleton/);
  assert.match(previewBody, /v_stored_hash is null/);
  assert.ok(previewBody.includes("pg_catalog.sha256(pg_catalog.convert_to(v_token, 'UTF8'))"), "candidate is hashed");
  assert.ok(previewBody.includes("pg_catalog.encode(pg_catalog.sha256"), "digest encoded as hex");
  assert.ok(previewBody.includes("<> v_stored_hash"), "digest compared to stored hash");
  assert.match(previewBody, /raise exception 'preview access denied' using errcode = '42501'/);
});

test("STRUCTURAL: only anon may execute preview RPC; real execution privileges stay untouched", () => {
  assert.ok(sql.includes(`revoke all on function ${previewSignature} from public, anon, authenticated, service_role;`));
  assert.ok(sql.includes(`grant execute on function ${previewSignature} to anon;`));
  assert.doesNotMatch(sql, /grant execute[^;]*to (?:service_role|authenticated|public)\b/i);
  assert.doesNotMatch(sql, /create (?:or replace )?function public\.submit_preinscripcion\(/);
  assert.doesNotMatch(sql, /grant[^;]*submit_preinscripcion\(uuid/i);
});

test("STRUCTURAL: isolated preview tables enforce is_test, own dedup/idempotency/rate limits, and private RLS", () => {
  for (const table of ["preview_registrations", "preview_cycle_groups", "preview_rate_windows", "preview_access"]) {
    assert.match(sql, new RegExp(`create table prereg_private\\.${table} \\(`, "i"), table);
    assert.match(sql, new RegExp(`alter table prereg_private\\.${table} enable row level security`, "i"), table);
  }
  assert.match(sql, /is_test boolean not null default true check \(is_test = true\)/);
  assert.match(sql, /new\.is_test is distinct from true/);
  assert.match(sql, /status varchar\(20\) not null default 'recibida'\s+check \(status = 'recibida'\)/);
  assert.match(sql, /idempotency_key uuid not null unique/);
  assert.match(sql, /unique \(course_year, student_hash\)/);
  assert.match(sql, /primary key \(rate_hash, window_day\)/);
  assert.match(sql, /submissions smallint not null check \(submissions between 1 and 5\)/);
  assert.match(sql, /on conflict \(rate_hash, window_day\) do update[\s\S]*prereg_private\.preview_rate_windows\.submissions < 5/);
  assert.match(sql, /pg_advisory_xact_lock\(pg_catalog\.hashtextextended\('prereg-preview:key:' \|\| p_key::text, 0\)\)/);
  assert.match(sql, /student_name varchar\(160\)/);
  assert.match(sql, /pedagogical_notes varchar\(1000\)/);
  assert.match(sql, /whatsapp varchar\(15\) not null check \(whatsapp ~ '\^\[0-9\]\{10,15\}\$'\)/);
  assert.doesNotMatch(sql, /confirmed_(?:group|slot)/i);
  assert.doesNotMatch(sql, /\breferences\b/i);
  // No schema-wide, default-privilege or all-objects operations: revokes
  // explicitly name only the newly created preview objects.
  assert.doesNotMatch(sql, /revoke all on schema/i);
  assert.doesNotMatch(sql, /alter default privileges/i);
  assert.doesNotMatch(sql, /on all (?:tables|functions) in schema/i);
  assert.match(sql, /revoke all on table prereg_private\.preview_cycle_groups, prereg_private\.preview_registrations, prereg_private\.preview_rate_windows, prereg_private\.preview_access from public, anon, authenticated, service_role;/);
  assert.match(sql, /revoke all on function prereg_private\.guard_preview_registration\(\), prereg_private\.guard_preview_access\(\) from public, anon, authenticated, service_role;/);
  assert.doesNotMatch(sql, /create (?:or replace )?view|create policy/i);
});

test("STRUCTURAL: preview rows validate against preview groups only; owner cleanup is not blocked", () => {
  assert.match(sql, /from prereg_private\.preview_cycle_groups c where c\.course_year = new\.course_year/);
  assert.match(sql, /before insert on prereg_private\.preview_registrations/);
  // Immutability was waived: no update/delete/truncate prohibition on rows
  // or groups, so the owner can clean up test data. is_test guards remain.
  assert.doesNotMatch(sql, /protect_preview_(?:registration|cycle_group)/);
  assert.doesNotMatch(sql, /before (?:update or delete|truncate) on prereg_private\.preview_registrations/);
  assert.doesNotMatch(sql, /before update on prereg_private\.preview_cycle_groups/);
  assert.doesNotMatch(sql, /immutable/i);
});

test("STRUCTURAL: singleton access table starts unprovisioned and locked, with no hardcoded digest anywhere", () => {
  assert.match(sql, /singleton boolean primary key default true check \(singleton\)/);
  assert.match(sql, /token_hash varchar\(64\) check \(token_hash ~ '\^\[a-f0-9\]\{64\}\$'\)/);
  assert.match(sql, /insert into prereg_private\.preview_access \(singleton, token_hash\) values \(true, null\)/);
  assert.match(sql, /before update or delete on prereg_private\.preview_access/);
  assert.match(sql, /new\.singleton is distinct from old\.singleton/);
  const withoutPatterns = (sql + "\n" + docs + "\n" + engine).replaceAll("^[a-f0-9]{64}$", "");
  assert.doesNotMatch(withoutPatterns, /(?<![0-9a-zA-Z$])[0-9a-f]{48}(?![0-9a-zA-Z$])/);
});

test("STRUCTURAL: migration is additive and touches no real records, admin surfaces or links", () => {
  assert.match(sql, /\bbegin;[\s\S]*\bcommit;\s*$/);
  assert.doesNotMatch(sql, /alter table prereg_private\.(?:registrations|cycle_groups|rate_windows)\b/i);
  assert.doesNotMatch(sql, /drop (?:table|function|trigger|schema|constraint|index)/i);
  assert.doesNotMatch(sql, /create or replace function/i);
  assert.doesNotMatch(sql, /public\.admin_|set_registration_status|admin_audit/i);
  assert.doesNotMatch(sql, /(?:update|delete from|truncate) prereg_private\.(?:registrations|cycle_groups|rate_windows)\b/i);
});

test("STRUCTURAL: engine script proves denied calls, same-student isolation and no interference inside rollback", () => {
  assert.match(engine, /\bbegin;[\s\S]*\brollback;\s*$/);
  for (const marker of [
    "request.headers",
    "set local role",
    "unprovisioned",
    "wrong token",
    "empty token",
    "missing header",
    "same student",
    "real state unchanged",
    "preview counters",
    "is_test",
    "operator cleanup",
    "revoked",
    "has_function_privilege",
    "has_table_privilege",
    "relrowsecurity",
    "no foreign keys",
    "limited",
    "duplicate",
    "replayed",
    "conflict",
  ]) assert.ok(engine.includes(marker), marker);
  for (const role of ["anon", "authenticated", "service_role"]) assert.ok(engine.includes(`'${role}'`), role);
});

test("STRUCTURAL: operator docs cover provisioning, rotation/revocation and the no-admin boundary", () => {
  for (const marker of [
    "x-prereg-preview-token",
    "request.headers",
    "preview_access",
    "token_hash = NULL",
    "sha256sum",
    "nunca",
    "anon",
    "publishable",
    "S2",
    "S3",
    "no hay panel",
    "limpieza",
    "BEGIN",
    "ROLLBACK",
  ]) assert.ok(docs.includes(marker), marker);
  assert.doesNotMatch(docs, /NEXT_PUBLIC_[A-Z_]*(?:TOKEN|SECRET)[A-Z_]*\s*=/);
  assert.doesNotMatch(docs, /inmutable/i);
});
