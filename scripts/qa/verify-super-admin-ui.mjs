/**
 * Browser verification of the Super Admin portal's UI-level test cases.
 *
 * These 17 cases are about what the SCREEN does — an outage banner instead of a
 * fabricated zero, a confirm before a dropdown soft-deletes a tenant, a print
 * stylesheet that drops the sidebar. None of them can be proved by a unit test or
 * an API call, so this drives a real browser against a real backend.
 *
 * Run it with the stack up:
 *
 *   # backend on :8000 against your database, then
 *   cd ERP_SMS/frontend/website   (the console is its /super-admin)
 *   GATEWAY_URL=http://127.0.0.1:8000 NEXT_PUBLIC_API_URL= npm run build
 *   GATEWAY_URL=http://127.0.0.1:8000 npx next start -p 3105
 *   node ERP_SMS/scripts/qa/verify-super-admin-ui.mjs
 *
 * Two things that will waste your time if you do not know them:
 *
 *   * GATEWAY_URL is baked into .next/routes-manifest.json at BUILD time, so
 *     setting it only on `next start` silently proxies to whatever the default
 *     is — which is the production box. Check the manifest if results look odd.
 *   * NEXT_PUBLIC_API_URL must be EMPTY (same-origin, as in production behind
 *     nginx). Unset, the client calls localhost:8000 absolutely and CORS blocks it.
 *
 * The login helper backs off on failure because the portal's own rate limiter is
 * 5 sign-ins per 60s per IP, and this suite opens roughly nine sessions.
 */
import { chromium } from "playwright";
const APP = "http://127.0.0.1:3105/super-admin";
const EXE = "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome";
const results = [];
const rec = (id, what, pass, detail = "") => {
  results.push({ id, pass });
  console.log(`${pass ? "PASS" : "FAIL"}  ${id.padEnd(12)} ${what}${detail ? "\n        " + detail : ""}`);
};
const browser = await chromium.launch({ executablePath: EXE, args: ["--no-sandbox"] });

/** A fresh, logged-in page. `routes` are installed BEFORE the app loads so
 *  outage simulations apply to the very first fetch, and never leak between checks. */
async function session(routes = []) {
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 950 } });
  const page = await ctx.newPage();
  for (let attempt = 0; ; attempt++) {
    await page.goto(`${APP}/login`, { waitUntil: "domcontentloaded" });
    await page.click('button[type="submit"]');
    try { await page.waitForURL("**/dashboard", { timeout: 12000 }); break; }
    catch (e) {
      if (attempt >= 5) throw e;
      // Almost certainly our own rate limiter (5 sign-ins / 60s / IP). Wait it out.
      await page.waitForTimeout(14000);
    }
  }
  for (const [pattern, handler] of routes) await page.route(pattern, handler);
  return { ctx, page };
}
const die = s => r => r.fulfill({ status: s, contentType: "application/json", body: '{"error":{"code":"boom","message":"service down"}}' });

// ---------- SA-SCH-016 / 017 / INT-015 / SCH-018 / RES-016 / TEN-003 --------
{
  const { ctx, page } = await session();
  await page.goto(`${APP}/schools`, { waitUntil: "domcontentloaded" });
  await page.waitForSelector("table tbody tr", { timeout: 20000 });
  await page.waitForFunction(() => !document.body.innerText.includes("Loading"), { timeout: 10000 }).catch(()=>{});
  await page.waitForTimeout(800);

  const row = page.locator("table tbody tr", { hasText: "Green Valley" }).first();
  const cells = (await row.locator("td").allTextContents()).map(t => t.trim());
  const owner = cells[1] ?? "", members = cells[3] ?? "";
  rec("SA-SCH-016", "Owner Admin shows a real value", /@/.test(owner), `owner = ${owner}`);
  rec("SA-SCH-017", "Members shows a real count", /^\d+$/.test(members), `members = ${members}`);
  const meta = await page.evaluate(() => localStorage.getItem("skolar.admin.schoolmeta"));
  rec("SA-INT-015", "not sourced from the browser-local meta store",
      /@/.test(owner) && (!meta || !meta.includes(owner)),
      `localStorage schoolmeta = ${meta ? "present" : "absent"}`);

  const tbl = await page.textContent("table");
  rec("SA-SCH-018", "no unresolvable <slug>.skolarbot.com advertised",
      !tbl.includes(".skolarbot.com") && tbl.includes("green-valley"), "rows print the slug");

  const boxes = page.locator('table tbody input[type="checkbox"]');
  const n = await boxes.count();
  const labels = [];
  for (let i = 0; i < Math.min(n, 3); i++) labels.push(await boxes.nth(i).getAttribute("aria-label"));
  rec("SA-RES-016", "row checkboxes carry accessible names",
      n > 0 && labels.every(l => l?.startsWith("Select ")), labels.join(" | "));

  await row.locator("td button").first().click();
  await page.waitForTimeout(1000);
  const deep = page.url().includes("tenant=green-valley");
  await page.goBack(); await page.waitForTimeout(1200);
  const back = (await page.textContent("body")).includes("Tenant Directory") && !page.url().includes("tenant=");
  rec("SA-TEN-003", "profile deep-links, and Back returns to the list", deep && back,
      `open url = /schools?tenant=green-valley`);
  await ctx.close();
}

// ---------- SA-SCH-005: an unrecognised status must not read as Active ------
{
  const { ctx, page } = await session([["**/api/tenancy/schools?**", async route => {
    const res = await route.fetch(); const j = await res.json();
    j.items = j.items.map(s => s.slug === "green-valley" ? { ...s, status: "pending_review" } : s);
    await route.fulfill({ response: res, json: j });
  }]]);
  await page.goto(`${APP}/schools`, { waitUntil: "domcontentloaded" });
  await page.waitForSelector("table tbody tr", { timeout: 20000 });
  await page.waitForTimeout(700);
  const first = (await page.locator("table tbody tr", { hasText: "Green Valley" }).first().textContent()).trim();
  const body = await page.textContent("main");
  rec("SA-SCH-005", "an unknown status is NOT shown as Active",
      first.includes("Unknown") && !first.includes("Active") && body.includes("Unknown status"),
      `row badge = Unknown, and its own KPI tile appears`);
  await ctx.close();
}

// ---------- SA-DASH-009 / SA-ERR-003: analytics + total outage --------------
{
  const { ctx, page } = await session([["**/api/analytics/platform**", die(500)]]);
  await page.goto(`${APP}/dashboard`, { waitUntil: "domcontentloaded" });
  await page.waitForTimeout(3500);
  const body = await page.textContent("main");
  const banner = body.includes("Platform analytics are unavailable");
  const zeroed = /Total Schools[\s\S]{0,30}\b0\b/.test(body);
  rec("SA-DASH-009", "analytics outage banners instead of showing 0", banner && !zeroed,
      banner ? "banner shown; tiles read —" : "NO banner");
  await ctx.close();
}
{
  const { ctx, page } = await session([["**/api/analytics/**", r => r.abort()],
                                       ["**/api/tenancy/schools**", r => r.abort()],
                                       ["**/api/platform-health", r => r.abort()]]);
  await page.goto(`${APP}/dashboard`, { waitUntil: "domcontentloaded" }).catch(()=>{});
  await page.waitForTimeout(4000);
  const body = await page.textContent("main");
  rec("SA-ERR-003", "a total outage is distinguishable from an empty platform",
      body.includes("Platform analytics are unavailable") || body.includes("Couldn't load"));
  await ctx.close();
}

// ---------- SA-ERR-004 / SA-SCH-030: schools API failure --------------------
{
  const { ctx, page } = await session([["**/api/tenancy/schools?**", die(500)]]);
  await page.goto(`${APP}/schools`, { waitUntil: "domcontentloaded" });
  await page.waitForTimeout(3500);
  const body = await page.textContent("main");
  const errored = body.includes("Couldn't load the tenant directory");
  const lied = body.includes("No schools yet");
  const retry = await page.locator("button", { hasText: "Retry" }).count();
  rec("SA-ERR-004", "outage on /schools is not reported as 'no schools'", errored && !lied);
  rec("SA-SCH-030", "the list reports the failure and offers a retry", errored && retry > 0,
      `retry controls = ${retry}`);
  await ctx.close();
}

// ---------- SA-ORP-010 / SA-ISO-015: ERP screens refuse platform scope ------
{
  const { ctx, page } = await session();
  for (const [id, path, label] of [["SA-ORP-010", "/students", "Students"], ["SA-ISO-015", "/staff", "Staff"]]) {
    await page.goto(`${APP}${path}`, { waitUntil: "domcontentloaded" });
    await page.waitForTimeout(1600);
    const body = await page.textContent("main");
    const guarded = body.includes("Choose a school first");
    const addBtn = await page.locator("button", { hasText: /Add (Student|Staff)/ }).count();
    const rows = await page.locator("table tbody tr").count();
    rec(id, `${label} refuses to run without a school`, guarded && addBtn === 0 && rows === 0,
        `guard=${guarded} addButtons=${addBtn} rows=${rows}`);
  }
  await ctx.close();
}

// ---------- SA-ORP-006: /members offers only assignable roles ---------------
{
  const { ctx, page } = await session();
  await page.goto(`${APP}/members`, { waitUntil: "domcontentloaded" });
  await page.waitForTimeout(1600);
  const opts = await page.locator("select option").allTextContents();
  rec("SA-ORP-006", "the role select offers no invalid 'admin' role",
      opts.length > 0 && !opts.map(o => o.toLowerCase().trim()).includes("admin"),
      `options: ${opts.join(", ")}`);
  await ctx.close();
}

// ---------- SA-SUB-024 / SA-NFR-019: destructive controls confirm -----------
{
  const { ctx, page } = await session();
  await page.goto(`${APP}/subscriptions`, { waitUntil: "domcontentloaded" });
  await page.waitForSelector("table tbody tr", { timeout: 20000 });
  await page.waitForTimeout(700);
  let asked = null, patched = false;
  page.on("dialog", async d => { asked = d.message(); await d.dismiss(); });
  page.on("request", r => { if (r.method() === "PATCH" && r.url().includes("/api/tenancy/schools/")) patched = true; });
  const statusSel = page.locator("table tbody tr").first().locator("select").nth(1);
  await statusSel.selectOption("archived");
  await page.waitForTimeout(1500);
  rec("SA-SUB-024", "archiving from the dropdown asks first",
      !!asked && asked.includes("Archive") && !patched,
      asked ? `dialog: "${asked.split("\n")[0]}" — dismissed, no PATCH sent` : "NO dialog");
  rec("SA-NFR-019", "the least-visible destructive control is guarded too",
      !!asked && !patched);
  await ctx.close();
}

// ---------- SA-RPX-008: the print stylesheet actually applies ---------------
{
  const { ctx, page } = await session();
  await page.goto(`${APP}/schools`, { waitUntil: "domcontentloaded" });
  await page.waitForSelector("table tbody tr", { timeout: 20000 });
  await page.emulateMedia({ media: "print" });
  await page.waitForTimeout(400);
  const st = await page.evaluate(() => {
    const g = (sel, prop) => { const el = document.querySelector(sel); return el ? getComputedStyle(el)[prop] : "(absent)"; };
    return {
      sidebar: g("aside", "display"),
      topbar: g("header", "display"),
      scroller: g(".overflow-x-auto", "overflow-x"),
      bodyBg: getComputedStyle(document.body).backgroundColor,
    };
  });
  rec("SA-RPX-008", "print hides chrome and unclips wide tables",
      st.sidebar === "none" && st.topbar === "none" && st.scroller === "visible",
      `sidebar=${st.sidebar} topbar=${st.topbar} table-scroller=${st.scroller} body=${st.bodyBg}`);
  await ctx.close();
}

// ---------- SA-DASH-025: Plan Mix names its population ----------------------
{
  const { ctx, page } = await session();
  await page.goto(`${APP}/dashboard`, { waitUntil: "domcontentloaded" });
  await page.waitForTimeout(3000);
  const body = await page.textContent("main");
  const m = body.match(/Across the (\d+) live tenants? — archived tenants excluded/);
  rec("SA-DASH-025", "Plan Mix states the population it describes",
      !!m && Number(m[1]) > 0, m ? m[0] : "caption absent");
  await ctx.close();
}

await browser.close();
const bad = results.filter(r => !r.pass);
console.log("\n" + "=".repeat(72));
console.log(`${results.length - bad.length}/${results.length} passed`);
if (bad.length) console.log("still failing: " + bad.map(b => b.id).join(", "));
