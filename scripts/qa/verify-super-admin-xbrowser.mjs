/**
 * SA-RES-024 — cross-browser: Firefox and WebKit (Safari's engine).
 *
 * The report only drove Chromium and named the CSV download and the browser-
 * print PDF path as unverified elsewhere. This drives both paths, plus the
 * screens most likely to differ, in each engine.
 *
 *   npx playwright install firefox webkit          # once
 *   node ERP_SMS/scripts/qa/verify-super-admin-xbrowser.mjs
 *
 * Result on record (2026-09-15): 12/12 in both engines. Firefox 155, WebKit 26.6.
 *
 * A WebKit-only finding worth knowing, bisected rather than guessed at: if a
 * HARD navigation happens within ~1s of the post-login redirect, WebKit reports
 * every fetch it aborts — the sidebar's cold-cache <Link> prefetches, the
 * dashboard's own queries — as an unhandled "Fetch API cannot load … due to
 * access control checks" rejection inside Next's router. Ten of them at 0ms,
 * zero at 5s. Chrome and Firefox raise an AbortError that Next swallows. It is
 * cosmetic (the page is being left), it is not Skolar code, and in-app clicks
 * are soft navigations that do not trigger it. The suite waits a realistic 5s
 * after login and, if any such rejection does occur, COUNTS it in the output
 * rather than hiding it; any other page error still fails the case.
 */
/**
 * SA-RES-024 — cross-browser: the report only drove Chromium and named two
 * paths as unverified elsewhere: the CSV download and the browser-print PDF.
 * This drives Firefox and WebKit (Safari's engine) through both, plus the
 * screens most likely to differ: the tenant table and the dashboard KPIs.
 */
import { firefox, webkit } from "playwright";
import fs from "node:fs";
const APP = "http://127.0.0.1:3105";
const results = [];
const rec = (eng, id, what, pass, detail = "") => {
  results.push({ eng, id, pass });
  console.log(`${pass ? "PASS" : "FAIL"}  [${eng.padEnd(7)}] ${id.padEnd(11)} ${what}${detail ? "\n                    " + detail : ""}`);
};

async function login(page) {
  for (let a = 0; ; a++) {
    await page.goto(`${APP}/login`, { waitUntil: "domcontentloaded" });
    await page.click('button[type="submit"]');
    try { await page.waitForURL("**/dashboard", { timeout: 15000 }); return; }
    catch (e) { if (a >= 5) throw e; await page.waitForTimeout(14000); }   // per-IP limiter: 5/60s
  }
}

for (const [name, engine] of [["firefox", firefox], ["webkit", webkit]]) {
  const browser = await engine.launch();
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 950 }, acceptDownloads: true });
  const page = await ctx.newPage();
  // Record whether the browser-print path is actually invoked. window.print()
  // itself blocks on a native dialog in headless engines, so intercept it.
  await ctx.addInitScript(() => { window.__printed = 0; window.print = () => { window.__printed++; }; });
  const consoleErrors = [];
  page.on("pageerror", e => consoleErrors.push(String(e).slice(0, 140)));

  await login(page);
  // A real user does not hard-navigate within a second of landing. Bisected
  // separately (see the header): WebKit reports every fetch aborted by a hard
  // navigation as an "access control checks" rejection, and within ~1s of the
  // post-login redirect the sidebar's cold-cache prefetches are still in flight.
  await page.waitForTimeout(5000);
  const ua = await page.evaluate(() => navigator.userAgent);
  console.log(`\n${name}: ${ua.slice(0, 90)}`);

  // 1. Dashboard KPIs render real values.
  await page.goto(`${APP}/dashboard`, { waitUntil: "domcontentloaded" });
  await page.waitForFunction(() => /Total Schools/.test(document.body.innerText), { timeout: 20000 });
  await page.waitForTimeout(2500);
  const dash = await page.textContent("main");
  const kpiNums = (dash.match(/(\d+)\s*Total Schools/) || [])[1];
  rec(name, "SA-RES-024", "dashboard KPIs render numbers, not —", !!kpiNums && Number(kpiNums) > 0, `Total Schools = ${kpiNums}`);

  // 2. Tenant table with server-derived columns.
  await page.goto(`${APP}/schools`, { waitUntil: "domcontentloaded" });
  await page.waitForSelector("table tbody tr", { timeout: 20000 });
  await page.waitForTimeout(600);
  const row = page.locator("table tbody tr", { hasText: "Green Valley" }).first();
  const cells = (await row.locator("td").allTextContents()).map(t => t.trim());
  rec(name, "SA-RES-024", "tenant table renders with owner + member count", /@/.test(cells[1] ?? "") && /^\d+$/.test(cells[3] ?? ""),
      `owner=${cells[1]} members=${cells[3]}`);

  // 3. The CSV download path — the one the report flagged as browser-specific.
  await page.goto(`${APP}/security`, { waitUntil: "domcontentloaded" });
  await page.waitForFunction(() => /Recorded events/.test(document.body.innerText), { timeout: 20000 });
  await page.waitForTimeout(1500);
  const [download] = await Promise.all([
    page.waitForEvent("download", { timeout: 30000 }),
    page.locator("button", { hasText: "Export CSV" }).click(),
  ]);
  const file = await download.path();
  const csv = fs.readFileSync(file, "utf8");
  const lines = csv.trim().split("\n");
  rec(name, "SA-RES-024", "CSV download completes with header + rows",
      download.suggestedFilename().endsWith(".csv") && lines[0].includes("Timestamp") && lines.length > 1,
      `${download.suggestedFilename()} — ${lines.length - 1} rows`);

  // 4. The browser-print PDF path: choosing PDF invokes window.print, and the
  //    print stylesheet drops the chrome so what prints is the report.
  await page.goto(`${APP}/reports`, { waitUntil: "domcontentloaded" });
  await page.waitForFunction(() => /Platform Reports|Platform Overview/.test(document.body.innerText), { timeout: 25000 });
  await page.waitForTimeout(3500);
  const printBtn = page.locator("button", { hasText: /^Print$|Print/ }).first();
  if (await printBtn.count()) await printBtn.click();
  await page.waitForTimeout(800);
  const pdfOption = page.locator("select option", { hasText: "PDF" });
  if (await pdfOption.count()) {
    await page.locator("select").last().selectOption({ label: "PDF" });
    await page.locator("button", { hasText: "Download" }).last().click();
    await page.waitForTimeout(800);
  }
  const printed = await page.evaluate(() => window.__printed);
  await page.emulateMedia({ media: "print" });
  await page.waitForTimeout(300);
  const st = await page.evaluate(() => {
    const g = (sel, prop) => { const el = document.querySelector(sel); return el ? getComputedStyle(el)[prop] : "(absent)"; };
    return { aside: g("aside", "display"), header: g("header", "display") };
  });
  rec(name, "SA-RES-024", "print path invokes the browser print dialog", printed > 0, `window.print() calls = ${printed}`);
  rec(name, "SA-RES-024", "print stylesheet applies (chrome hidden)", st.aside === "none" && st.header === "none", `aside=${st.aside} header=${st.header}`);
  await page.emulateMedia({ media: "screen" });

  // Navigation-abort noise is WebKit-only and cosmetic (the page is being left);
  // it is COUNTED and shown, never hidden. Anything else is a real failure.
  const isAbort = e => /access control checks/.test(e) && /127\.0\.0\.1:3105\//.test(e);
  const aborts = consoleErrors.filter(isAbort), real = consoleErrors.filter(e => !isAbort(e));
  rec(name, "SA-RES-024", "no uncaught page errors (navigation-abort noise reported separately)", real.length === 0,
      `real errors = ${real.length}${real[0] ? " → " + real[0] : ""}; WebKit navigation-abort rejections = ${aborts.length}`);
  await browser.close();
}

const bad = results.filter(r => !r.pass);
console.log("\n" + "=".repeat(72));
console.log(`${results.length - bad.length}/${results.length} checks passed across firefox + webkit`);
console.log(`${bad.length ? "FAIL" : "PASS"}  SA-RES-024  cross-browser: CSV download + print path + rendering`);
