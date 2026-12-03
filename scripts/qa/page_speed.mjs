// Page-speed sweep: open every page in a portal's sidebar, signed in, and time it.
//
// For each page it records how long until the page settles (no network for 600 ms
// and no "Loading…" left on screen), the slowest API call the page made, failed
// API calls, and script errors. Run it twice: the first pass on `next dev` includes
// compiling each route; the second is what a user of a built portal waits for.
//
//   PLAYWRIGHT=/path/to/node_modules/playwright/index.mjs \
//   node scripts/qa/page_speed.mjs [--portal principal|teacher|parent|student] [--passes 2] [--only /finance] [--out speed.json]
//
// Environment: SKOLAR_API (default http://localhost:8000), SKOLAR_<PORTAL>_URL
// (default the portal's path on the website, http://localhost:3000/app etc.), SKOLAR_DEMO_PASSWORD (default skolar123),
// CHROME (a Chrome / Chromium binary, if Playwright's own is not installed).

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const { chromium } = await import(process.env.PLAYWRIGHT ?? "playwright");

const args = Object.fromEntries(
  process.argv.slice(2).reduce((acc, a, i, all) => (a.startsWith("--") ? [...acc, [a.slice(2), all[i + 1]?.startsWith("--") || all[i + 1] === undefined ? "1" : all[i + 1]]] : acc), []),
);
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const API = process.env.SKOLAR_API ?? "http://localhost:8000";
const PORTALS = {
  principal: { url: process.env.SKOLAR_PRINCIPAL_URL ?? "http://localhost:3000/app", email: "principal@greenvalley.edu", key: "principal", nav: "frontend/website/portals/principal/components/shell/Sidebar.tsx" },
  teacher: { url: process.env.SKOLAR_TEACHER_URL ?? "http://localhost:3000/staff", email: "teacher@demo.skolarbot.com", key: "teacher", nav: "frontend/website/portals/staff/lib/nav.ts" },
  parent: { url: process.env.SKOLAR_PARENT_URL ?? "http://localhost:3000/parent", email: "parent@demo.skolarbot.com", key: "parent", nav: "frontend/website/portals/parent/components/shell/Sidebar.tsx" },
  student: { url: process.env.SKOLAR_STUDENT_URL ?? "http://localhost:3000/student", email: "student@demo.skolarbot.com", key: "student", nav: "frontend/website/portals/student/components/shell/Sidebar.tsx" },
};
const portal = PORTALS[args.portal ?? "principal"];
const PASSES = Number(args.passes ?? 2);
const SETTLE_MS = 600;
const PAGE_BUDGET_MS = 30_000;

// The sidebar is what people click, so it is the list of pages that matter.
const src = fs.readFileSync(path.join(ROOT, portal.nav), "utf8");
// Menu group headings (header: true) are not pages.
let routes = [...new Set([...src.matchAll(/\{ href: "([^"]+)", label: "([^"]+)"[^}\n]*\}/g)].filter((m) => !/header: true/.test(m[0])).map((m) => m[1]))];
if (args.only) routes = routes.filter((r) => r.startsWith(args.only));

const j = async (u, o = {}) => {
  const r = await fetch(API + u, o);
  if (!r.ok) throw new Error(`${u} answered ${r.status}`);
  return r.json();
};
const login = await j("/api/auth/login", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ email: portal.email, password: process.env.SKOLAR_DEMO_PASSWORD ?? "skolar123" }) });
const h = { authorization: "Bearer " + login.access_token, "content-type": "application/json" };
const user = await j("/api/auth/me", { headers: h });
const mem = (await j("/api/tenancy/memberships/me", { headers: h }))[0];
const sw = await j("/api/tenancy/context/switch", { method: "POST", headers: h, body: JSON.stringify({ school_id: mem.school_id }) });

const browser = await chromium.launch(process.env.CHROME ? { executablePath: process.env.CHROME } : {});
const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
await ctx.addInitScript(([k, t, u, s, r]) => {
  localStorage.setItem(`skolar.${k}.token`, t);
  localStorage.setItem(`skolar.${k}.user`, u);
  localStorage.setItem(`skolar.${k}.school`, s);
  if (r) localStorage.setItem(`skolar.${k}.refresh`, r);
}, [portal.key, sw.access_token, JSON.stringify(user), JSON.stringify(mem), login.refresh_token]);
const page = await ctx.newPage();

let inflight = 0;
let lastNet = Date.now();
let calls = [];
let errors = [];
const began = new WeakMap();
page.on("request", (r) => { if (r.resourceType() === "fetch" || r.resourceType() === "xhr") { inflight++; lastNet = Date.now(); began.set(r, Date.now()); } });
page.on("crash", () => errors.push("page crashed"));
const done = (r, failed) => {
  if (r.resourceType() !== "fetch" && r.resourceType() !== "xhr") return;
  inflight = Math.max(0, inflight - 1);
  lastNet = Date.now();
  const ms = began.has(r) ? Date.now() - began.get(r) : null;
  const u = new URL(r.url());
  if (u.pathname.startsWith("/api/")) calls.push({ url: u.pathname, ms, failed });
};
page.on("requestfinished", async (r) => {
  const res = await r.response().catch(() => null);
  done(r, res && res.status() >= 400 ? res.status() : false);
});
page.on("requestfailed", (r) => done(r, "network"));
page.on("pageerror", (e) => errors.push(String(e).slice(0, 160)));

async function settle(start) {
  // Network idle (nothing in flight for 500 ms), then no "Loading…" or spinner left in the page.
  await page.waitForLoadState("networkidle", { timeout: PAGE_BUDGET_MS }).catch(() => undefined);
  for (;;) {
    const elapsed = Date.now() - start;
    if (elapsed > PAGE_BUDGET_MS) return { ms: elapsed, timedOut: true };
    const loading = await page.locator("main").getByText(/^Loading/).count().catch(() => 0);
    const spin = await page.locator("main .animate-spin").count().catch(() => 0);
    if (!loading && !spin) return { ms: Math.max(0, Date.now() - start - 500), timedOut: false };
    await page.waitForTimeout(150);
  }
}

const results = [];
for (let pass = 1; pass <= PASSES; pass++) {
  for (const route of routes) {
    calls = [];
    errors = [];
    inflight = 0;
    const start = Date.now();
    lastNet = start;
    let status = null;
    try {
      const res = await page.goto(portal.url + route, { waitUntil: "domcontentloaded", timeout: PAGE_BUDGET_MS * 3 });
      status = res?.status() ?? null;
    } catch (e) {
      errors.push(String(e).slice(0, 160));
    }
    const s = await settle(start);
    const slowest = calls.filter((c) => c.ms !== null).sort((a, b) => b.ms - a.ms)[0] ?? null;
    const failed = calls.filter((c) => c.failed);
    results.push({ pass, route, status, ms: s.ms, timedOut: s.timedOut, apiCalls: calls.length, slowest, failed: failed.map((f) => `${f.url} ${f.failed}`), errors: [...errors] });
    const flag = s.timedOut ? "TIMEOUT" : failed.length || errors.length ? "ISSUES" : "";
    console.log(`pass ${pass}  ${String(s.ms).padStart(6)} ms  ${route.padEnd(48)} ${slowest ? `slowest ${slowest.url} ${slowest.ms} ms` : ""} ${flag}`);
  }
}
await browser.close();

const last = results.filter((r) => r.pass === PASSES);
const byTime = [...last].sort((a, b) => b.ms - a.ms);
console.log(`\n${last.length} pages, pass ${PASSES}: median ${byTime[Math.floor(byTime.length / 2)]?.ms ?? 0} ms`);
console.log("Slowest pages:");
for (const r of byTime.slice(0, 15)) console.log(`  ${String(r.ms).padStart(6)} ms  ${r.route}  ${r.slowest ? `(${r.slowest.url} ${r.slowest.ms} ms)` : ""}`);
const apis = {};
for (const r of last) for (const c of r.slowest ? [r.slowest] : []) apis[c.url] = Math.max(apis[c.url] ?? 0, c.ms);
console.log("Slowest API calls:");
for (const [u, ms] of Object.entries(apis).sort((a, b) => b[1] - a[1]).slice(0, 15)) console.log(`  ${String(ms).padStart(6)} ms  ${u}`);
const bad = last.filter((r) => r.timedOut || r.failed.length || r.errors.length || (r.status && r.status >= 400));
console.log(`Pages with problems: ${bad.length}`);
for (const r of bad) console.log(`  ${r.route}  ${r.status ?? ""} ${r.timedOut ? "timed out " : ""}${[...r.failed, ...r.errors].join("; ")}`);
if (args.out) fs.writeFileSync(args.out, JSON.stringify(results, null, 2));
process.exit(bad.length ? 1 : 0);
