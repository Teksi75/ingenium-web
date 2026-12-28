import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";
import { test } from "node:test";
import vm from "node:vm";
import ts from "typescript";

// Focused preview-gate tests: the pure server gate in lib/preinscripcion/preview.ts
// plus structural guards that no preview secret or env reaches client components.
const require = createRequire(import.meta.url);
const root = path.resolve(import.meta.dirname, "..");

function loadPreview() {
  const filename = path.join(root, "lib/preinscripcion/preview.ts");
  const source = fs.readFileSync(filename, "utf8");
  assert.doesNotMatch(source, /\.NEXT_PUBLIC_|\["']NEXT_PUBLIC_/, "preview gate must never use client-exposed env vars");
  const { outputText } = ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
    fileName: filename,
  });
  const loadedModule = { exports: {} };
  const localRequire = (specifier) => {
    if (specifier === "server-only") return {};
    if (specifier.startsWith("node:")) return require(specifier);
    throw new Error(`Unsupported import in preview.ts: ${specifier}`);
  };
  new vm.Script(`(function(exports, require, module) {\n${outputText}\n})`, { filename })
    .runInThisContext()(loadedModule.exports, localRequire, loadedModule);
  return loadedModule.exports;
}

const preview = loadPreview();
const TOKEN = "a".repeat(64);
function validEnv(overrides = {}) {
  const env = {
    VERCEL_ENV: "preview",
    VERCEL_GIT_COMMIT_REF: "feat/reactivar-preinscripciones",
    PREINSCRIPCION_PREVIEW_URL: "https://preview-project.supabase.co",
    PREINSCRIPCION_PREVIEW_PUBLISHABLE_KEY: "sb_publishable_syntheticValue123",
    PREINSCRIPCION_PREVIEW_TOKEN: TOKEN,
    ...overrides,
  };
  for (const key of Object.keys(env)) if (env[key] === undefined) delete env[key];
  return env;
}

test("preview gate accepts only preview env + exact branch + all three valid variables", () => {
  assert.deepEqual(preview.previewStorageConfig(validEnv()), {
    url: "https://preview-project.supabase.co",
    publishableKey: "sb_publishable_syntheticValue123",
    token: TOKEN,
  });
  assert.equal(preview.isPreviewEnvironment(validEnv()), true);
  // A trailing-slash project URL normalizes to its origin, like the real storage config.
  assert.equal(preview.previewStorageConfig(validEnv({ PREINSCRIPCION_PREVIEW_URL: "https://preview-project.supabase.co/" }))?.url,
    "https://preview-project.supabase.co");
});

test("preview gate fails closed for every non-preview environment or wrong branch", () => {
  for (const overrides of [
    { VERCEL_ENV: "production" },
    { VERCEL_ENV: "development" },
    { VERCEL_ENV: "Preview" },
    { VERCEL_ENV: undefined },
    { VERCEL_GIT_COMMIT_REF: "main" },
    { VERCEL_GIT_COMMIT_REF: "feat/reactivar-preinscripciones " },
    { VERCEL_GIT_COMMIT_REF: undefined },
  ]) {
    assert.equal(preview.previewStorageConfig(validEnv(overrides)), null, JSON.stringify(overrides));
  }
  assert.equal(preview.isPreviewEnvironment({ VERCEL_ENV: "production" }), false);
  assert.equal(preview.isPreviewEnvironment({}), false);
});

test("preview gate rejects invalid preview URL, publishable key and token", () => {
  for (const url of [undefined, "", "http://preview-project.supabase.co", "not a url",
    "https://preview-project.supabase.co/rest/v1", "https://preview-project.supabase.co/?x=1",
    "https://user:pass@preview-project.supabase.co", "https://preview-project.supabase.co/#frag",
    " https://preview-project.supabase.co"]) {
    assert.equal(preview.previewStorageConfig(validEnv({ PREINSCRIPCION_PREVIEW_URL: url })), null, `url: ${url}`);
  }
  for (const key of [undefined, "", "sb_publishable_", "sb_publishable_has space",
    "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.synthetic-service-role",
    "SB_PUBLISHABLE_syntheticValue123", "sb_publishable_synthetic\nvalue"]) {
    assert.equal(preview.previewStorageConfig(validEnv({ PREINSCRIPCION_PREVIEW_PUBLISHABLE_KEY: key })), null, `key: ${key}`);
  }
  for (const token of [undefined, "", "a".repeat(63), "a".repeat(65), "A".repeat(64),
    "g".repeat(64), `${TOKEN}\n`, ` ${TOKEN}`]) {
    assert.equal(preview.previewStorageConfig(validEnv({ PREINSCRIPCION_PREVIEW_TOKEN: token })), null, `token: ${token}`);
  }
});

test("preview gate is server-only by import graph: only the server page and API module import it", () => {
  const allowedRuntime = new Set(["app/preinscripcion/page.tsx", "lib/preinscripcion/server.ts"]);
  const roots = ["app", "components", "lib"];
  const files = roots.flatMap((dir) => fs.readdirSync(path.join(root, dir), { recursive: true })
    .filter((name) => /\.(ts|tsx)$/.test(name))
    .map((name) => path.join(dir, name).split(path.sep).join("/")));
  for (const file of files) {
    const source = fs.readFileSync(path.join(root, file), "utf8");
    if (!/from\s+["'][^"']*preinscripcion\/preview["']|from\s+["']\.\/preview["']/.test(source)) continue;
    if (file === "lib/preinscripcion/storage.ts") {
      assert.match(source, /import type\s*\{[^}]*\}\s*from\s+["']\.\/preview["']/, "storage may reference the preview type only");
      continue;
    }
    assert.ok(allowedRuntime.has(file), `${file} must not import the preview gate`);
  }
});

test("no client component references preview env vars or process.env", () => {
  const dir = path.join(root, "components/preinscripcion");
  for (const file of fs.readdirSync(dir).filter((name) => name.endsWith(".tsx"))) {
    const source = fs.readFileSync(path.join(dir, file), "utf8");
    assert.doesNotMatch(source, /PREINSCRIPCION_PREVIEW|VERCEL_|NEXT_PUBLIC|process\.env/, file);
  }
});

test("preview docs name the gate variables, the preview RPC and how to disable preview", () => {
  const doc = fs.readFileSync(path.join(root, "docs/preinscripciones-preview.md"), "utf8");
  for (const text of ["VERCEL_ENV", "VERCEL_GIT_COMMIT_REF", "feat/reactivar-preinscripciones",
    "PREINSCRIPCION_PREVIEW_URL", "PREINSCRIPCION_PREVIEW_PUBLISHABLE_KEY", "PREINSCRIPCION_PREVIEW_TOKEN",
    "submit_preinscripcion_preview", "x-prereg-preview-token"]) {
    assert.ok(doc.includes(text), `docs missing: ${text}`);
  }
  assert.match(doc, /[Dd]esactivar/, "docs must explain how to disable preview");
  assert.ok(doc.includes("sb_publishable_"));
  assert.match(doc, /64/, "docs must state the token shape (64 lowercase hex)");
});
