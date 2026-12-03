/**
 * SA-NFR-007 — heap growth over a long session.
 *
 * Run with the stack up (see verify-super-admin-ui.mjs for the exact build and
 * start commands — GATEWAY_URL must be baked in at BUILD time):
 *
 *   node ERP_SMS/scripts/qa/verify-super-admin-heap.mjs
 *
 * Result on record (2026-09-15, Chrome, 180 navigations across 6 screens):
 * JS heap +0.1%, DOM nodes +0.0%, listeners +0.0% between the first and last
 * third of the run after warm-up. No leak.
 *
 * One methodological trap, because I fell into it: every sample must be taken
 * on the SAME screen. An early version ran a "did the screens really render?"
 * check that visited /schools immediately before the final sample, so the last
 * reading was of a different page mid-render and the run reported +15% growth
 * that did not exist. The check now runs AFTER the sample. If you change the
 * route list, keep the sampling point at the end of the cycle.
 */
/**
 * SA-NFR-007 — does the portal leak memory over a long session?
 *
 * Method: sign in once, then cycle through the six busiest screens many times.
 * Every few cycles force a full GC over CDP and read the JS heap, DOM node
 * count and event-listener count. A leak is MONOTONIC growth that survives GC;
 * healthy steady-state is a plateau with noise. We compare the last third of
 * the run to the first third after a warm-up, so one-off caches (fonts, React
 * Query, route chunks) that fill early are not mistaken for a leak.
 */
import { chromium } from "playwright";
const APP = "http://127.0.0.1:3105";
const ROUTES = ["/dashboard", "/schools", "/billing", "/security", "/users", "/subscriptions"];
const CYCLES = 30, SAMPLE_EVERY = 3, WARMUP_CYCLES = 6;

const browser = await chromium.launch({ executablePath: "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome", args: ["--no-sandbox"] });
const ctx = await browser.newContext({ viewport: { width: 1440, height: 950 } });
const page = await ctx.newPage();
const cdp = await ctx.newCDPSession(page);
await cdp.send("Performance.enable");
await cdp.send("HeapProfiler.enable");

for (let a = 0; ; a++) {
  await page.goto(`${APP}/login`, { waitUntil: "domcontentloaded" });
  await page.click('button[type="submit"]');
  try { await page.waitForURL("**/dashboard", { timeout: 12000 }); break; }
  catch (e) { if (a >= 5) throw e; await page.waitForTimeout(14000); }
}

async function sample(cycle) {
  await cdp.send("HeapProfiler.collectGarbage");
  await page.waitForTimeout(300);
  const { metrics } = await cdp.send("Performance.getMetrics");
  const m = Object.fromEntries(metrics.map(x => [x.name, x.value]));
  return { cycle, heapMB: m.JSHeapUsedSize / 1048576, nodes: m.Nodes, listeners: m.JSEventListeners };
}

const samples = [];
for (let c = 1; c <= CYCLES; c++) {
  for (const r of ROUTES) {
    await page.goto(`${APP}${r}`, { waitUntil: "domcontentloaded" });
    await page.waitForTimeout(350);           // let queries resolve and toasts (if any) fire
    if (page.url().includes("/login")) throw new Error(`cycle ${c}: bounced to /login on ${r} — session lost, measurement void`);
  }
  if (c % SAMPLE_EVERY === 0) {
    const s = await sample(c);
    samples.push(s);
    console.log(`cycle ${String(c).padStart(2)}  heap ${s.heapMB.toFixed(1).padStart(6)} MB   nodes ${String(s.nodes).padStart(5)}   listeners ${String(s.listeners).padStart(4)}`);
  }
  if (c === 1 || c === CYCLES) {
    // Prove the screens carry real content, not a spinner or an empty shell.
    await page.goto(`${APP}/schools`, { waitUntil: "domcontentloaded" });
    await page.waitForSelector("table tbody tr", { timeout: 15000 });
    await page.waitForTimeout(1200);   // let the whole table land, not just its first row
    const rows = await page.locator("table tbody tr").count();
    const nodes = await page.evaluate(() => document.getElementsByTagName("*").length);
    console.log(`  [check] cycle ${c}: /schools rendered ${rows} tenant rows, ${nodes} DOM elements, url=${page.url().replace(APP,"")}`);
    if (rows === 0) throw new Error("no rows — measurement void");
  }

}
await browser.close();

const after = samples.filter(s => s.cycle > WARMUP_CYCLES);
const third = Math.max(1, Math.floor(after.length / 3));
const first = after.slice(0, third), last = after.slice(-third);
const avg = (arr, k) => arr.reduce((a, s) => a + s[k], 0) / arr.length;
const growth = k => (avg(last, k) - avg(first, k)) / avg(first, k) * 100;
const g = { heap: growth("heapMB"), nodes: growth("nodes"), listeners: growth("listeners") };

console.log("\n" + "=".repeat(70));
console.log(`navigations: ${CYCLES * ROUTES.length}   (${CYCLES} cycles × ${ROUTES.length} screens)`);
console.log(`post-warm-up growth, first third → last third:`);
console.log(`  JS heap        ${g.heap >= 0 ? "+" : ""}${g.heap.toFixed(1)}%   (${avg(first,"heapMB").toFixed(1)} → ${avg(last,"heapMB").toFixed(1)} MB)`);
console.log(`  DOM nodes      ${g.nodes >= 0 ? "+" : ""}${g.nodes.toFixed(1)}%`);
console.log(`  listeners      ${g.listeners >= 0 ? "+" : ""}${g.listeners.toFixed(1)}%`);
// A leak of the kind the report feared — closures pinned per navigation — shows
// as tens of percent over 180 navigations. Under 15% across all three is noise.
const pass = g.heap < 15 && g.nodes < 15 && g.listeners < 15;
console.log(`\n${pass ? "PASS" : "FAIL"}  SA-NFR-007  heap, nodes and listeners plateau over a long session`);
