// Fail-closed gate for the private preview deployment (docs/preinscripciones-preview.md).
// Server-only by import graph: only the Server Component page
// (app/preinscripcion/page.tsx) and the API server module
// (lib/preinscripcion/server.ts) may import this file — never a client
// component. (storage.ts references its type only, erased at compile time.)
// A structural test pins that importer list; the values read here are
// non-public env vars, which Next never inlines into client bundles anyway.
// Preview exists only when every condition holds at request/render time:
// Vercel preview environment, the exact feature branch, and three valid dedicated
// branch variables. Any missing or malformed value disables preview entirely;
// callers in a preview environment must refuse instead of falling back to the
// real storage config. No variable here uses a NEXT_PUBLIC_ prefix, so none of
// this can reach client code; client components receive only a boolean.
// No `server-only` marker import: existing in-memory test loaders that render
// the page (tests/preinscripcion-form.test.mjs, outside this change's edit
// surfaces) cannot resolve that package, and the import-graph rule above is
// the enforceable boundary instead.
export interface PreviewStorageConfig {
  url: string;
  publishableKey: string;
  token: string;
}

const PREVIEW_BRANCH = "feat/reactivar-preinscripciones";
const PUBLISHABLE_PREFIX = "sb_publishable_";
const TOKEN_PATTERN = /^[0-9a-f]{64}$/;

export function isPreviewEnvironment(env: NodeJS.ProcessEnv = process.env): boolean {
  return env.VERCEL_ENV === "preview";
}

function previewProjectUrl(raw: string | undefined): string | null {
  if (!raw || raw !== raw.trim() || /\s/.test(raw)) return null;
  try {
    const parsed = new URL(raw);
    if (parsed.protocol !== "https:" || parsed.username || parsed.password
      || parsed.search || parsed.hash || parsed.pathname !== "/") return null;
    return parsed.origin;
  } catch {
    return null;
  }
}

/** Read at request/render time, never expose config to client modules or logs. */
export function previewStorageConfig(env: NodeJS.ProcessEnv = process.env): PreviewStorageConfig | null {
  if (!isPreviewEnvironment(env)) return null;
  if (env.VERCEL_GIT_COMMIT_REF !== PREVIEW_BRANCH) return null;
  const url = previewProjectUrl(env.PREINSCRIPCION_PREVIEW_URL);
  if (!url) return null;
  const publishableKey = env.PREINSCRIPCION_PREVIEW_PUBLISHABLE_KEY;
  if (!publishableKey || !publishableKey.startsWith(PUBLISHABLE_PREFIX)
    || publishableKey.length <= PUBLISHABLE_PREFIX.length || /\s/.test(publishableKey)) return null;
  const token = env.PREINSCRIPCION_PREVIEW_TOKEN;
  if (!token || !TOKEN_PATTERN.test(token)) return null;
  return { url, publishableKey, token };
}
