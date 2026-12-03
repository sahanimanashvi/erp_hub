"use client";

import { useCallback, useEffect, useMemo, useState, type FormEvent } from "react";
import Link from "next/link";
import {
  BookOpen, Download, ExternalLink, Globe, KeyRound, LogOut, MessageCircle, MessageSquareText, MousePointerClick,
  RefreshCw, Smartphone, TrendingUp, UserRound, Users,
} from "lucide-react";

/**
 * /admin — the marketing view of skolarbot.com, behind an access key.
 *
 * Not a portal page on purpose: the people who need "how many visitors, how
 * many demo requests, from where" are the marketing team, who do not hold a
 * super-admin login and should not. One shared key (MARKETING_ACCESS_KEY on
 * the backend) opens it; the key travels as a header on every request and is
 * kept only in this tab's sessionStorage, so closing the tab closes the page.
 *
 * All figures come from the platform's own event sink (/api/marketing), fed by
 * the site's tracker in lib/track.ts — not from GA4, which nobody here can
 * query without a Google service account. GA4 stays the deep dive.
 */
const KEY_STORE = "skolar.admin.key";
const RANGES = [7, 30, 90] as const;
type Range = (typeof RANGES)[number];

type Summary = {
  days: number; since: string;
  kpis: {
    visitors: number; visitors_prev: number; pageviews: number; pageviews_prev: number;
    leads: number; leads_prev: number; conversion_pct: number | null; whatsapp_optins: number;
    apk_downloads: number; portal_opens: number; notify_signups: number; failed_submissions: number;
  };
  series: { date: string; pageviews: number; visitors: number; leads: number }[];
  top_pages: { key: string; count: number }[];
  top_referrers: { key: string; count: number }[];
  top_campaigns: { key: string; count: number }[];
  lead_sources: { key: string; count: number }[];
  devices: Record<string, number>;
};
type Lead = {
  id: string; created_at: string; name: string; email: string; school: string; phone: string; message: string;
  whatsapp_consent: boolean; consent_at: string | null; source_path: string; referrer: string;
  utm_source: string; utm_medium: string; utm_campaign: string; emailed: boolean;
};

type PortalVisitor = {
  id: string; created_at: string; name: string; email: string; phone: string;
  role: string; role_label: string; portal: string; path: string;
};
type BlogExits = {
  reasons: { key: string; label: string; count: number }[];
  items: { id: string; created_at: string; slug: string; reason: string; reason_label: string; detail: string }[];
};
const PORTAL_LABEL: Record<string, string> = {
  principal: "Principal", staff: "Teacher", student: "Student", parent: "Parent", "super-admin": "Super admin",
};

class KeyRejected extends Error {}

async function call<T>(path: string, key: string): Promise<T> {
  const res = await fetch(path, { headers: { "X-Marketing-Key": key }, cache: "no-store" });
  if (res.status === 401 || res.status === 403) throw new KeyRejected("Wrong access key");
  if (!res.ok) throw new Error(`Server answered ${res.status}`);
  return res.json();
}

const fmt = (n: number | null | undefined) => (n === null || n === undefined ? "—" : n.toLocaleString("en-IN"));
const when = (iso: string) => new Date(iso).toLocaleString("en-IN", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });
function change(now: number, prev: number): string {
  if (prev === 0) return now === 0 ? "no change" : "new this period";
  const d = ((now - prev) / prev) * 100;
  return `${d >= 0 ? "▲" : "▼"} ${Math.abs(d).toFixed(0)}% vs previous ${""}period`;
}

/* ------------------------------------------------------------------ pieces */
function Tile({ label, value, sub, icon, tone }: { label: string; value: string; sub?: string; icon: React.ReactNode; tone: string }) {
  return (
    <div className="rounded-[22px] border border-site-navy/[.07] bg-white p-5 shadow-site-card">
      <div className="flex items-center justify-between">
        <span className="text-[13px] font-bold uppercase tracking-[.1em] text-site-navy/60">{label}</span>
        <span className="grid h-9 w-9 place-items-center rounded-[12px] text-white" style={{ background: tone }}>{icon}</span>
      </div>
      <p className="mt-3 text-[34px] font-extrabold leading-none tracking-[-.03em] text-site-navy tabular-nums">{value}</p>
      {sub && <p className="mt-2 text-[13px] font-medium text-site-navy/65">{sub}</p>}
    </div>
  );
}

function Trend({ series }: { series: Summary["series"] }) {
  const W = 760, H = 210, L = 38, B = 26, T = 10;
  const n = series.length;
  const maxV = Math.max(1, ...series.map((s) => s.visitors));
  const maxL = Math.max(1, ...series.map((s) => s.leads));
  const x = (i: number) => L + (i / Math.max(1, n - 1)) * (W - L - 10);
  const bw = Math.max(2, (W - L - 10) / Math.max(1, n) - 2);
  const yV = (v: number) => T + (1 - v / maxV) * (H - T - B);
  const yL = (v: number) => T + (1 - v / maxL) * (H - T - B);
  const path = series.map((s, i) => `${i ? "L" : "M"}${x(i).toFixed(1)},${yL(s.leads).toFixed(1)}`).join(" ");
  const every = n > 40 ? 10 : n > 14 ? 5 : 1;
  return (
    <div className="overflow-x-auto">
      <svg viewBox={`0 0 ${W} ${H}`} className="h-[230px] w-full min-w-[560px]" role="img" aria-label="Visitors and demo requests per day">
        {[0, 0.5, 1].map((t) => (
          <g key={t}>
            <line x1={L} x2={W - 10} y1={yV(maxV * t)} y2={yV(maxV * t)} stroke="#E2E8F0" strokeDasharray="3 3" />
            <text x={L - 6} y={yV(maxV * t) + 4} fontSize="11" textAnchor="end" fill="#5E6C87">{Math.round(maxV * t)}</text>
          </g>
        ))}
        {series.map((s, i) => (
          <rect key={s.date} x={x(i) - bw / 2} y={yV(s.visitors)} width={bw} height={H - B - yV(s.visitors)} rx="2" fill="#1D6FE8" opacity="0.35">
            <title>{`${s.date}: ${s.visitors} visitors · ${s.pageviews} page views · ${s.leads} demo requests`}</title>
          </rect>
        ))}
        <path d={path} fill="none" stroke="#F26A21" strokeWidth="2.5" strokeLinejoin="round" />
        {series.map((s, i) => s.leads > 0 && <circle key={`c${s.date}`} cx={x(i)} cy={yL(s.leads)} r="3.5" fill="#F26A21" />)}
        {series.map((s, i) => i % every === 0 && (
          <text key={`t${s.date}`} x={x(i)} y={H - 8} fontSize="11" textAnchor="middle" fill="#5E6C87">{s.date.slice(5)}</text>
        ))}
      </svg>
      <p className="mt-1 flex gap-5 text-[13px] font-medium text-site-navy/65">
        <span><i className="mr-1 inline-block h-2.5 w-2.5 rounded-sm bg-site-blue/40 align-middle" />Visitors per day</span>
        <span><i className="mr-1 inline-block h-2.5 w-2.5 rounded-full bg-site-orange align-middle" />Demo requests per day (own scale, max {maxL})</span>
      </p>
    </div>
  );
}

function Ranked({ title, rows, empty, colour = "#1D6FE8" }: { title: string; rows: { key: string; count: number }[]; empty: string; colour?: string }) {
  const max = Math.max(1, ...rows.map((r) => r.count));
  return (
    <div className="rounded-[22px] border border-site-navy/[.07] bg-white p-5 shadow-site-card">
      <h3 className="text-[15px] font-extrabold text-site-navy">{title}</h3>
      {rows.length === 0 ? <p className="mt-3 text-[14px] text-site-navy/65">{empty}</p> : (
        <ul className="mt-3 space-y-[10px]">
          {rows.map((r) => (
            <li key={r.key} className="text-[14px]">
              <div className="flex items-center justify-between gap-3"><span className="truncate font-medium text-site-navy" title={r.key}>{r.key}</span><span className="shrink-0 tabular-nums text-site-navy/70">{fmt(r.count)}</span></div>
              <div className="mt-1 h-[6px] rounded-full bg-site-tint"><div className="h-[6px] rounded-full" style={{ width: `${(r.count / max) * 100}%`, background: colour }} /></div>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

function csv(rows: Lead[]): string {
  const head = ["created_at", "name", "email", "phone", "school", "message", "whatsapp_consent", "consent_at", "source_path", "referrer", "utm_source", "utm_medium", "utm_campaign", "emailed"] as const;
  const esc = (v: unknown) => `"${String(v ?? "").replace(/"/g, '""')}"`;
  return [head.join(","), ...rows.map((r) => head.map((k) => esc(r[k])).join(","))].join("\n");
}

/* ------------------------------------------------------------------ page */
export default function AdminPage() {
  const [key, setKey] = useState<string>("");
  const [draft, setDraft] = useState("");
  const [keyError, setKeyError] = useState("");
  const [days, setDays] = useState<Range>(30);
  const [summary, setSummary] = useState<Summary | null>(null);
  const [leads, setLeads] = useState<Lead[]>([]);
  const [visitors, setVisitors] = useState<PortalVisitor[]>([]);
  const [exits, setExits] = useState<BlogExits | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    try { setKey(sessionStorage.getItem(KEY_STORE) ?? ""); } catch { /* private mode */ }
  }, []);

  const load = useCallback(async (k: string, d: Range) => {
    setLoading(true); setError("");
    try {
      const [s, l, v, x] = await Promise.all([
        call<Summary>(`/api/marketing/summary?days=${d}`, k),
        call<Lead[]>(`/api/marketing/leads?days=${d}&limit=500`, k),
        call<PortalVisitor[]>(`/api/marketing/portal-visitors?days=${d}&limit=500`, k),
        call<BlogExits>(`/api/marketing/blog-exits?days=${d}&limit=500`, k),
      ]);
      setSummary(s); setLeads(l); setVisitors(v); setExits(x);
    } catch (e) {
      if (e instanceof KeyRejected) {
        setKey(""); setKeyError("That key was not accepted.");
        try { sessionStorage.removeItem(KEY_STORE); } catch { /* ignore */ }
      } else {
        setError(e instanceof Error ? e.message : "Could not load");
      }
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { if (key) void load(key, days); }, [key, days, load]);
  // Fresh numbers while the page sits open on a screen.
  useEffect(() => {
    if (!key) return;
    const id = setInterval(() => void load(key, days), 60_000);
    return () => clearInterval(id);
  }, [key, days, load]);

  function submitKey(e: FormEvent) {
    e.preventDefault();
    const k = draft.trim();
    if (!k) return;
    try { sessionStorage.setItem(KEY_STORE, k); } catch { /* ignore */ }
    setKeyError(""); setKey(k);
  }
  function signOut() {
    try { sessionStorage.removeItem(KEY_STORE); } catch { /* ignore */ }
    setKey(""); setSummary(null); setLeads([]); setVisitors([]); setExits(null);
  }
  function exportCsv() {
    const blob = new Blob([csv(leads)], { type: "text/csv;charset=utf-8" });
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob); a.download = `demo-requests-${days}d.csv`; a.click();
    URL.revokeObjectURL(a.href);
  }

  const devices = useMemo(() => {
    const d = summary?.devices ?? {};
    const total = Object.values(d).reduce((a, b) => a + b, 0) || 1;
    return ["desktop", "mobile", "tablet"].map((k) => ({ key: k, pct: Math.round(((d[k] ?? 0) / total) * 100) }));
  }, [summary]);

  /* ---- key gate ---- */
  if (!key) {
    return (
      <main className="grid min-h-screen place-items-center bg-site-dark px-6">
        <form onSubmit={submitKey} className="w-full max-w-[420px] rounded-[28px] bg-white p-8 shadow-[0_30px_80px_rgba(0,0,0,.45)]">
          <div className="flex items-center gap-3">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src="/skolarbot-mark.png" alt="" className="h-10 w-10 object-contain"
              loading="lazy"
              decoding="async" />
            <div>
              <p className="text-[18px] font-extrabold text-site-navy">Marketing admin</p>
              <p className="text-[13px] font-medium text-site-navy/65">skolarbot.com analytics</p>
            </div>
          </div>
          <label className="mt-6 block">
            <span className="mb-[6px] block text-[13px] font-bold text-site-navy">Access key</span>
            <div className="flex items-center gap-2 rounded-[12px] border border-site-navy/15 px-3 focus-within:border-site-blue focus-within:ring-2 focus-within:ring-site-blue/15">
              <KeyRound className="h-4 w-4 text-site-navy/50" />
              <input
                type="password" inputMode="numeric" autoComplete="off" autoFocus
                value={draft} onChange={(e) => setDraft(e.target.value)}
                className="w-full bg-transparent py-3 text-[16px] font-medium text-site-navy outline-none"
                placeholder="Enter the key"
              />
            </div>
          </label>
          {keyError && <p className="mt-2 text-[13px] font-semibold text-red-600">{keyError}</p>}
          <button type="submit" className="mt-5 w-full rounded-full bg-site-cta py-[13px] text-[15px] font-bold text-white shadow-[0_10px_24px_rgba(242,106,33,.35)]">
            Open dashboard
          </button>
          <p className="mt-4 text-center text-[12.5px] text-site-navy/55">Ask the team for the key. Nothing here is public.</p>
        </form>
      </main>
    );
  }

  const k = summary?.kpis;
  return (
    <main className="min-h-screen bg-site-tint">
      <header className="sticky top-0 z-20 border-b border-site-navy/10 bg-white/90 backdrop-blur">
        <div className="mx-auto flex max-w-[1500px] flex-wrap items-center justify-between gap-3 px-6 py-3">
          <div className="flex items-center gap-3">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src="/skolarbot-mark.png" alt="" className="h-9 w-9 object-contain"
              loading="lazy"
              decoding="async" />
            <div>
              <p className="text-[17px] font-extrabold leading-none text-site-navy">Marketing admin</p>
              <p className="mt-[3px] text-[12px] font-semibold text-site-navy/60">Who visited skolarbot.com, who asked for a demo, and from where</p>
            </div>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <div className="flex rounded-full border border-site-navy/15 bg-white p-[3px]">
              {RANGES.map((r) => (
                <button key={r} type="button" onClick={() => setDays(r)}
                  className={`rounded-full px-3 py-[6px] text-[13px] font-bold ${days === r ? "bg-site-navy text-white" : "text-site-navy/70 hover:bg-site-tint"}`}>
                  {r} days
                </button>
              ))}
            </div>
            <button type="button" onClick={() => void load(key, days)} className="inline-flex items-center gap-1 rounded-full border border-site-navy/15 bg-white px-3 py-[7px] text-[13px] font-bold text-site-navy hover:bg-site-tint" title="Refresh">
              <RefreshCw className={`h-4 w-4 ${loading ? "animate-spin" : ""}`} /> Refresh
            </button>
            <button type="button" onClick={exportCsv} disabled={leads.length === 0} className="inline-flex items-center gap-1 rounded-full border border-site-navy/15 bg-white px-3 py-[7px] text-[13px] font-bold text-site-navy hover:bg-site-tint disabled:opacity-50">
              <Download className="h-4 w-4" /> Export CSV
            </button>
            <Link href="/blog-admin" className="inline-flex items-center gap-1 rounded-full border border-site-navy/15 bg-white px-3 py-[7px] text-[13px] font-bold text-site-navy hover:bg-site-tint">
              <BookOpen className="h-4 w-4" /> Blog
            </Link>
            <a href="https://analytics.google.com/" target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1 rounded-full border border-site-navy/15 bg-white px-3 py-[7px] text-[13px] font-bold text-site-navy hover:bg-site-tint">
              <ExternalLink className="h-4 w-4" /> GA4
            </a>
            <button type="button" onClick={signOut} className="inline-flex items-center gap-1 rounded-full px-3 py-[7px] text-[13px] font-bold text-site-navy/60 hover:text-site-navy" title="Forget the key in this tab">
              <LogOut className="h-4 w-4" /> Lock
            </button>
          </div>
        </div>
      </header>

      <div className="mx-auto max-w-[1500px] space-y-5 px-6 py-6">
        {error && <p className="rounded-[14px] border border-red-200 bg-red-50 px-4 py-3 text-[14px] font-semibold text-red-700">{error}</p>}

        <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
          <Tile label="Visitors" value={fmt(k?.visitors)} icon={<Users className="h-[18px] w-[18px]" />} tone="#1D6FE8"
            sub={k ? `${change(k.visitors, k.visitors_prev)} · ${fmt(k.pageviews)} page views` : undefined} />
          <Tile label="Demo requests" value={fmt(k?.leads)} icon={<MousePointerClick className="h-[18px] w-[18px]" />} tone="#F26A21"
            sub={k ? `${change(k.leads, k.leads_prev)}${k.failed_submissions ? ` · ${k.failed_submissions} failed to send` : ""}` : undefined} />
          <Tile label="Visitor → demo" value={k?.conversion_pct == null ? "—" : `${k.conversion_pct}%`} icon={<TrendingUp className="h-[18px] w-[18px]" />} tone="#16A34A"
            sub={k ? `${fmt(k.whatsapp_optins)} opted in to WhatsApp updates` : undefined} />
          <Tile label="App downloads" value={fmt(k?.apk_downloads)} icon={<Smartphone className="h-[18px] w-[18px]" />} tone="#7C3AED"
            sub={k ? `${fmt(k.portal_opens)} live-demo opens · ${fmt(k.notify_signups)} store sign-ups` : undefined} />
        </div>

        <section className="rounded-[22px] border border-site-navy/[.07] bg-white p-5 shadow-site-card">
          <div className="flex items-center justify-between gap-3">
            <h2 className="text-[15px] font-extrabold text-site-navy">Visitors and demo requests per day</h2>
            {summary && <span className="text-[12.5px] font-medium text-site-navy/60">since {new Date(summary.since).toLocaleDateString("en-IN", { day: "numeric", month: "short" })}</span>}
          </div>
          <div className="mt-3">{summary ? <Trend series={summary.series} /> : <div className="h-[230px] animate-pulse rounded-[16px] bg-site-tint" />}</div>
        </section>

        <div className="grid gap-4 lg:grid-cols-2 xl:grid-cols-4">
          <Ranked title="Top pages" rows={summary?.top_pages ?? []} empty="No page views yet." />
          <Ranked title="Referring sites" rows={summary?.top_referrers ?? []} empty="Only direct traffic so far." colour="#16A34A" />
          <Ranked title="Campaigns (utm)" rows={summary?.top_campaigns ?? []} empty="No tagged links yet — share links with ?utm_source=…&utm_medium=… to see them here." colour="#7C3AED" />
          <div className="rounded-[22px] border border-site-navy/[.07] bg-white p-5 shadow-site-card">
            <h3 className="text-[15px] font-extrabold text-site-navy">Devices</h3>
            <ul className="mt-3 space-y-[10px]">
              {devices.map((d) => (
                <li key={d.key} className="text-[14px]">
                  <div className="flex justify-between"><span className="font-medium capitalize text-site-navy">{d.key}</span><span className="tabular-nums text-site-navy/70">{d.pct}%</span></div>
                  <div className="mt-1 h-[6px] rounded-full bg-site-tint"><div className="h-[6px] rounded-full bg-site-teal" style={{ width: `${d.pct}%` }} /></div>
                </li>
              ))}
            </ul>
            <h3 className="mt-5 text-[15px] font-extrabold text-site-navy">Demo requests by source</h3>
            {(summary?.lead_sources ?? []).length === 0 ? <p className="mt-2 text-[14px] text-site-navy/65">None in this period.</p> : (
              <ul className="mt-2 space-y-1 text-[14px]">
                {summary!.lead_sources.map((r) => <li key={r.key} className="flex justify-between gap-3"><span className="truncate font-medium text-site-navy" title={r.key}>{r.key}</span><span className="tabular-nums text-site-navy/70">{r.count}</span></li>)}
              </ul>
            )}
          </div>
        </div>

        <section className="overflow-hidden rounded-[22px] border border-site-navy/[.07] bg-white shadow-site-card">
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-site-navy/[.07] px-5 py-4">
            <div>
              <h2 className="text-[15px] font-extrabold text-site-navy">Demo requests</h2>
              <p className="text-[12.5px] font-medium text-site-navy/60">Every Book a Demo submission in the last {days} days, newest first. Each was also emailed to the sales inbox.</p>
            </div>
            <span className="text-[14px] font-bold tabular-nums text-site-navy/70">{fmt(leads.length)} total</span>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full min-w-[980px] text-[14px]">
              <thead className="bg-site-tint text-left text-[11.5px] font-bold uppercase tracking-[.08em] text-site-navy/60">
                <tr>
                  <th className="px-5 py-3">When</th><th className="px-3 py-3">Name</th><th className="px-3 py-3">School</th>
                  <th className="px-3 py-3">Contact</th><th className="px-3 py-3">WhatsApp</th><th className="px-3 py-3">Source</th><th className="px-3 py-3">Message</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-site-navy/[.06]">
                {loading && leads.length === 0 && <tr><td colSpan={7} className="px-5 py-8 text-center text-site-navy/60">Loading…</td></tr>}
                {!loading && leads.length === 0 && <tr><td colSpan={7} className="px-5 py-8 text-center text-site-navy/60">No demo requests in this period. New submissions appear here the moment the form is sent.</td></tr>}
                {leads.map((l) => (
                  <tr key={l.id} className="align-top">
                    <td className="whitespace-nowrap px-5 py-3 text-site-navy/75">{when(l.created_at)}{!l.emailed && <span className="ml-2 rounded-full bg-red-100 px-2 py-[2px] text-[11px] font-bold text-red-700">email failed</span>}</td>
                    <td className="px-3 py-3 font-bold text-site-navy">{l.name}</td>
                    <td className="px-3 py-3 text-site-navy">{l.school}</td>
                    <td className="px-3 py-3">
                      <a href={`mailto:${l.email}`} className="font-medium text-site-blue hover:underline">{l.email}</a>
                      {l.phone && <div className="text-site-navy/75">{l.phone}</div>}
                    </td>
                    <td className="px-3 py-3">
                      {l.whatsapp_consent
                        ? <span className="inline-flex items-center gap-1 rounded-full bg-site-green-tint px-2 py-[3px] text-[12px] font-bold text-site-green"><MessageCircle className="h-3 w-3" /> opted in</span>
                        : <span className="text-[12px] font-medium text-site-navy/45">no</span>}
                    </td>
                    <td className="px-3 py-3 text-[12.5px] text-site-navy/75">
                      <div className="flex items-center gap-1"><Globe className="h-3 w-3" />{l.source_path || "—"}</div>
                      {(l.utm_source || l.referrer) && (
                        <div className="mt-[2px] truncate" title={l.utm_source ? `${l.utm_source} / ${l.utm_medium} / ${l.utm_campaign}` : l.referrer}>
                          {l.utm_source ? `${l.utm_source}${l.utm_medium ? ` / ${l.utm_medium}` : ""}${l.utm_campaign ? ` · ${l.utm_campaign}` : ""}` : l.referrer.replace(/^https?:\/\//, "").slice(0, 40)}
                        </div>
                      )}
                    </td>
                    <td className="max-w-[320px] px-3 py-3 text-site-navy/80"><span className="line-clamp-3" title={l.message}>{l.message || "—"}</span></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>

        <div className="grid gap-4 xl:grid-cols-2">
          <section className="overflow-hidden rounded-[22px] border border-site-navy/[.07] bg-white shadow-site-card">
            <div className="flex flex-wrap items-center justify-between gap-3 border-b border-site-navy/[.07] px-5 py-4">
              <div>
                <h2 className="inline-flex items-center gap-2 text-[15px] font-extrabold text-site-navy"><UserRound className="h-4 w-4" /> Portal visitors</h2>
                <p className="text-[12.5px] font-medium text-site-navy/60">Who filled in the pop-up on the portals in the last {days} days, newest first.</p>
              </div>
              <span className="text-[14px] font-bold tabular-nums text-site-navy/70">{fmt(visitors.length)} total</span>
            </div>
            <div className="max-h-[480px] overflow-auto">
              <table className="w-full min-w-[640px] text-[14px]">
                <thead className="sticky top-0 bg-site-tint text-left text-[11.5px] font-bold uppercase tracking-[.08em] text-site-navy/60">
                  <tr><th className="px-5 py-3">When</th><th className="px-3 py-3">Name</th><th className="px-3 py-3">Email / phone</th><th className="px-3 py-3">I am a</th><th className="px-3 py-3">Portal</th><th className="px-3 py-3">Page</th></tr>
                </thead>
                <tbody className="divide-y divide-site-navy/[.06]">
                  {visitors.length === 0 && <tr><td colSpan={6} className="px-5 py-8 text-center text-site-navy/60">{loading ? "Loading…" : "No portal visitors have filled in the pop-up in this period."}</td></tr>}
                  {visitors.map((v) => (
                    <tr key={v.id}>
                      <td className="whitespace-nowrap px-5 py-3 text-site-navy/75">{when(v.created_at)}</td>
                      <td className="px-3 py-3 font-semibold text-site-navy">{v.name || "—"}</td>
                      <td className="px-3 py-3">
                        {v.email
                          ? <a href={`mailto:${v.email}`} className="font-medium text-site-blue hover:underline">{v.email}</a>
                          : v.phone
                            ? <a href={`tel:+91${v.phone}`} className="font-medium text-site-blue hover:underline">{v.phone}</a>
                            : "—"}
                      </td>
                      <td className="px-3 py-3 text-site-navy/80">{v.role_label || "—"}</td>
                      <td className="px-3 py-3 font-semibold text-site-navy">{PORTAL_LABEL[v.portal] ?? v.portal}</td>
                      <td className="max-w-[200px] truncate px-3 py-3 text-[12.5px] text-site-navy/70" title={v.path}>{v.path || "—"}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>

          <section className="overflow-hidden rounded-[22px] border border-site-navy/[.07] bg-white shadow-site-card">
            <div className="flex flex-wrap items-center justify-between gap-3 border-b border-site-navy/[.07] px-5 py-4">
              <div>
                <h2 className="inline-flex items-center gap-2 text-[15px] font-extrabold text-site-navy"><MessageSquareText className="h-4 w-4" /> Why readers left the blog</h2>
                <p className="text-[12.5px] font-medium text-site-navy/60">Answers to the form that opens when a reader goes back from a post, last {days} days.</p>
              </div>
              <span className="text-[14px] font-bold tabular-nums text-site-navy/70">{fmt(exits?.items.length ?? 0)} total</span>
            </div>
            {exits && exits.items.length > 0 && (
              <div className="border-b border-site-navy/[.07] px-5 py-4">
                <Ranked title="Reasons" rows={exits.reasons.filter((r) => r.count > 0).sort((a, b) => b.count - a.count).map((r) => ({ key: r.label, count: r.count }))} empty="" colour="#F26A21" />
              </div>
            )}
            <div className="max-h-[480px] overflow-auto">
              <table className="w-full min-w-[520px] text-[14px]">
                <thead className="sticky top-0 bg-site-tint text-left text-[11.5px] font-bold uppercase tracking-[.08em] text-site-navy/60">
                  <tr><th className="px-5 py-3">When</th><th className="px-3 py-3">Post</th><th className="px-3 py-3">Reason</th></tr>
                </thead>
                <tbody className="divide-y divide-site-navy/[.06]">
                  {(exits?.items.length ?? 0) === 0 && <tr><td colSpan={3} className="px-5 py-8 text-center text-site-navy/60">{loading ? "Loading…" : "No answers in this period."}</td></tr>}
                  {exits?.items.map((x) => (
                    <tr key={x.id} className="align-top">
                      <td className="whitespace-nowrap px-5 py-3 text-site-navy/75">{when(x.created_at)}</td>
                      <td className="max-w-[200px] truncate px-3 py-3">
                        {x.slug ? <Link href={`/blog/${x.slug}`} className="font-medium text-site-blue hover:underline" title={x.slug}>{x.slug}</Link> : "—"}
                      </td>
                      <td className="px-3 py-3 text-site-navy">
                        <span className="font-semibold">{x.reason_label}</span>
                        {x.detail && <p className="mt-1 whitespace-pre-line text-[13px] text-site-navy/75">{x.detail}</p>}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>
        </div>

        <p className="text-center text-[12.5px] font-medium text-site-navy/50">
          First-party data from the site&apos;s own tracker · <Link href="/" className="underline">skolarbot.com</Link>
        </p>
      </div>
    </main>
  );
}
