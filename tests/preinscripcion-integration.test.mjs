import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";
import { test } from "node:test";
import vm from "node:vm";
import ts from "typescript";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";

const root = path.resolve(import.meta.dirname, "..");
const require = createRequire(import.meta.url);
const cache = new Map();
// Render the real components in memory: no server, generated output or credentials.
function load(relative) {
  if (cache.has(relative)) return cache.get(relative).exports;
  const filename = path.join(root, relative);
  const { outputText } = ts.transpileModule(fs.readFileSync(filename, "utf8"), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020, jsx: ts.JsxEmit.ReactJSX, esModuleInterop: true },
    fileName: filename,
  });
  const loadedModule = { exports: {} };
  cache.set(relative, loadedModule);
  const localRequire = (specifier) => {
    if (specifier === "server-only") return {};
    if (specifier.endsWith(".css")) return {};
    if (!specifier.startsWith(".") && !specifier.startsWith("@/")) return require(specifier);
    const base = specifier.startsWith("@/") ? specifier.slice(2) : path.relative(root, path.resolve(path.dirname(filename), specifier));
    const target = [`${base}.ts`, `${base}.tsx`].find((candidate) => fs.existsSync(path.join(root, candidate)));
    if (!target || target.startsWith("..")) throw new Error(`Unresolved import: ${specifier}`);
    return load(target);
  };
  new vm.Script(`(function(exports, require, module) {\n${outputText}\n})`, { filename }).runInThisContext()(loadedModule.exports, localRequire, loadedModule);
  return loadedModule.exports;
}
const { preinscripcionConfig: config } = load("lib/preinscripcion/config.ts");
const { ingeniumSectionsById: sections } = load("data/ingeniumSections.ts");
const { ingeniumContact: contact } = load("lib/contact.ts");
const { SITE_ORIGIN: origin } = load("lib/site.ts");
const render = (Component, props = {}) => renderToStaticMarkup(React.createElement(Component, props));
const ingreso = () => render(load("components/sections/IngresoSection.tsx").default);
const layout = load("app/layout.tsx");
const home = load("app/page.tsx");
const registration = load("app/preinscripcion/page.tsx");
const structuredData = (html) => [...html.matchAll(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/g)].map((match) => JSON.parse(match[1]));

test("admission section links visibly to the permanent route with configured cycle and distinct capacity", () => {
  // The section shares this config instance; pin the cycle open for the link
  // contract, then restore the configured operational state.
  const configuredStatus = config.status;
  try {
    config.status = "abiertas";
    const html = ingreso();
    const link = [...html.matchAll(/<a\b([^>]*)>([\s\S]*?)<\/a>/g)].find((match) => match[1].includes(`href="${config.path}"`));
    assert.ok(link, "Missing visible /preinscripcion link in the admission section");
    assert.ok(link[2].includes(config.program.title));
    assert.doesNotMatch(link[1], /target=|hidden|display:\s*none/);
    assert.ok(html.includes(`hasta ${config.maxStudentsPerGroup} estudiantes`));
    assert.match(html, /preparación para el ingreso/);
    assert.match(html, /apoyo escolar habitual/);
    assert.match(html, /primaria hasta 3 y secundaria hasta 4/);
  } finally {
    config.status = configuredStatus;
  }
});

test("sitemap lists only homepage and public form, without synthetic dates or receipt URLs", () => {
  const entries = load("app/sitemap.ts").default();
  assert.deepEqual(entries, [{ url: `${origin}/` }, { url: `${origin}${config.path}` }]);
});

test("existing admission copy and WhatsApp CTA survive alongside the new navigation", () => {
  const html = ingreso();
  const section = sections["ingreso-uncuyo"];
  for (const text of [section.title, section.body, "App exclusiva para alumnos de INGENIUM", "El acceso a la plataforma se solicita por WhatsApp", ...section.items.flatMap((item) => [item.title, item.body])]) {
    assert.ok(html.includes(text), `Missing original copy: ${text}`);
  }
  for (const cta of section.ctas) {
    assert.ok(html.includes(`href="${cta.href.replaceAll("&", "&amp;")}"`));
    assert.ok(html.includes(cta.label));
  }
  // Two WhatsApp links now: the original section CTA and the suspension notice.
  assert.equal((html.match(/href="https:\/\/wa\.me\//g) ?? []).length, 2);
  assert.match(html, /target="_blank" rel="noopener noreferrer"/);
  const groups = render(load("components/sections/GroupsSection.tsx").default);
  assert.ok(groups.includes("Primaria: hasta 3 estudiantes"));
  assert.ok(groups.includes("Secundaria: hasta 4 estudiantes"));
});

test("FAQ JSON-LD remains exact on the homepage and is not inherited by the form", () => {
  const homepage = render(layout.default, { children: React.createElement(home.default) });
  const formPage = render(layout.default, { children: React.createElement(registration.default) });
  const scripts = structuredData(homepage);
  assert.deepEqual(scripts.map((item) => item["@type"]), ["EducationalOrganization", "FAQPage"]);
  assert.deepEqual(scripts[1], {
    "@context": "https://schema.org", "@type": "FAQPage",
    mainEntity: sections.faq.items.filter((item) => item.body).map((item) => ({
      "@type": "Question", name: item.title, acceptedAnswer: { "@type": "Answer", text: item.body },
    })),
  });
  const visible = homepage.replace(/<script\b[^>]*>[\s\S]*?<\/script>/g, "");
  for (const item of sections.faq.items) {
    assert.ok(visible.includes(item.title));
    assert.ok(visible.includes(item.body));
  }
  assert.deepEqual(structuredData(formPage).map((item) => item["@type"]), ["EducationalOrganization"]);
  assert.deepEqual(structuredData(formPage)[0], scripts[0]);
});

test("organization identity and homepage metadata remain unchanged", () => {
  const title = "INGENIUM | Apoyo escolar e ingresos en Luján de Cuyo, Mendoza";
  const description = "Apoyo escolar para primaria y secundaria, preparación ETEC y preuniversitarios UTN y UNCuyo (Matemática y Física) en Luján de Cuyo, cerca de Chacras de Coria, Mendoza. Acompañamiento educativo personalizado, con clases individuales y grupales.";
  assert.equal(layout.metadata.title, title);
  assert.equal(layout.metadata.description, description);
  for (const meta of [layout.metadata.openGraph, layout.metadata.twitter]) {
    assert.equal(meta.title, title);
    assert.equal(meta.description, description);
  }
  assert.equal(layout.metadata.alternates.canonical, "/");
  assert.deepEqual(structuredData(render(layout.default))[0], {
    "@context": "https://schema.org", "@type": "EducationalOrganization", "@id": `${origin}/#organization`,
    name: "INGENIUM", description, url: origin, telephone: contact.whatsappNumber,
    address: { "@type": "PostalAddress", streetAddress: contact.addressParts.streetAddress, addressLocality: contact.addressParts.addressLocality, addressRegion: contact.addressParts.addressRegion, addressCountry: "AR" },
    hasMap: contact.googleMapsUrl, sameAs: ["https://www.instagram.com/ingenium_barbaratomba?igsh=ZDhzMWhuNTdzMWp3"],
  });
});

test("suspended cycle replaces the fillable form with a public notice and keeps the infrastructure reason private", () => {
  assert.equal(config.status, "suspendidas");
  const { suspension } = config;
  const page = render(registration.default);
  for (const text of [suspension.title, suspension.reason, suspension.scarcity, suspension.whatsappLabel]) {
    assert.ok(page.includes(text), `Missing suspension copy: ${text}`);
  }
  assert.doesNotMatch(page, /<form/);
  assert.doesNotMatch(page, /action="\/api\/preinscripcion"/);
  assert.doesNotMatch(page, /Pasos de la preinscripción/);
  assert.doesNotMatch(page, /Completar la preinscripción/);
  assert.doesNotMatch(page, /Supabase/i);
  const homepage = ingreso();
  assert.ok(homepage.includes(suspension.title));
  assert.ok(homepage.includes(suspension.scarcity));
  assert.doesNotMatch(homepage, /Supabase/i);
  // While suspended the homepage keeps the preregistration button visible but
  // inert: families can see it existed and will return, while WhatsApp carries
  // the only available action today.
  assert.doesNotMatch(homepage, new RegExp(`href="${config.path}"`));
  assert.ok(homepage.includes(config.program.title), "Missing visible disabled preregistration button");
  assert.match(homepage, /aria-disabled="true"/);
  assert.doesNotMatch(homepage, /deporte|inglés/i);
  // Families announce their interest on the institute's own WhatsApp, prefilled.
  const whatsapp = `https://wa.me/${contact.whatsappNumber.replace(/\D/g, "")}?text=${encodeURIComponent(suspension.whatsappMessage)}`;
  for (const [surface, html] of [["page", page], ["homepage", homepage]]) {
    assert.ok(html.includes(whatsapp), `Missing prefilled WhatsApp link on ${surface}`);
    assert.ok(html.includes("target=\"_blank\" rel=\"noopener noreferrer\""), `Missing safe external link on ${surface}`);
  }
});

const PREVIEW_ENV_KEYS = ["VERCEL_ENV", "VERCEL_GIT_COMMIT_REF", "PREINSCRIPCION_PREVIEW_URL", "PREINSCRIPCION_PREVIEW_PUBLISHABLE_KEY", "PREINSCRIPCION_PREVIEW_TOKEN"];
function withPreviewEnv(overrides, run) {
  const saved = Object.fromEntries(PREVIEW_ENV_KEYS.map((key) => [key, process.env[key]]));
  const env = {
    VERCEL_ENV: "preview",
    VERCEL_GIT_COMMIT_REF: "feat/reactivar-preinscripciones",
    PREINSCRIPCION_PREVIEW_URL: "https://preview-project.supabase.co",
    PREINSCRIPCION_PREVIEW_PUBLISHABLE_KEY: "sb_publishable_syntheticValue123",
    PREINSCRIPCION_PREVIEW_TOKEN: "b".repeat(64),
    ...overrides,
  };
  for (const [key, value] of Object.entries(env)) {
    if (value === undefined) delete process.env[key]; else process.env[key] = value;
  }
  try { return run(); } finally {
    for (const [key, value] of Object.entries(saved)) {
      if (value === undefined) delete process.env[key]; else process.env[key] = value;
    }
  }
}

test("valid preview gate renders the fillable form with a clear synthetic-data test notice while suspended", () => {
  withPreviewEnv({}, () => {
    const page = render(registration.default);
    assert.match(page, /<form/);
    assert.ok(page.includes('action="/api/preinscripcion"'));
    assert.ok(page.includes("Vista previa de prueba"), "missing preview test notice title");
    assert.ok(page.includes("datos ficticios"), "missing synthetic-data instruction");
    assert.match(page, /no reserva|sin reserva/i, "notice must say no real reservation");
    assert.ok(page.includes("no crea una preinscripción real"), "notice must deny a real preregistration");
    assert.doesNotMatch(page, new RegExp(config.suspension.title.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")));
    assert.doesNotMatch(page, /Supabase/i);
    assert.doesNotMatch(page, /sb_publishable_|PREINSCRIPCION_PREVIEW/);
  });
});

test("preview environment with an invalid gate keeps the suspension notice and renders no form", () => {
  withPreviewEnv({ PREINSCRIPCION_PREVIEW_TOKEN: "B".repeat(64) }, () => {
    const page = render(registration.default);
    assert.doesNotMatch(page, /<form/);
    assert.ok(page.includes(config.suspension.title));
    assert.doesNotMatch(page, /Vista previa de prueba/);
  });
  withPreviewEnv({ VERCEL_GIT_COMMIT_REF: "main" }, () => {
    const page = render(registration.default);
    assert.doesNotMatch(page, /<form/);
    assert.ok(page.includes(config.suspension.title));
  });
});

test("production ignores preview variables on the page and keeps the suspension notice", () => {
  withPreviewEnv({ VERCEL_ENV: "production" }, () => {
    const page = render(registration.default);
    assert.doesNotMatch(page, /<form/);
    assert.ok(page.includes(config.suspension.title));
  });
});

test("homepage stays suspended even in a valid preview deployment", () => {
  withPreviewEnv({}, () => {
    const html = ingreso();
    assert.doesNotMatch(html, new RegExp(`href="${config.path}"`));
    assert.ok(html.includes(config.suspension.title));
    assert.doesNotMatch(html, /Vista previa de prueba/);
  });
});

test("public form has its own canonical/title and return navigation without personal query parameters", () => {
  assert.equal(registration.metadata.title, config.program.title);
  assert.equal(registration.metadata.alternates.canonical, `${origin}${config.path}`);
  assert.equal(registration.metadata.openGraph.url, `${origin}${config.path}`);
  const html = render(registration.default);
  assert.match(html, /href="\/"[^>]*>← Volver a la portada/);
  assert.doesNotMatch(html, /href="[^"]*\?(?:publicCode|email|studentName)=/);
});
