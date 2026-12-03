"use client";

import { useMemo, useState, useRef, useEffect } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api, ApiClientError, fetchAllPages, type House, type HouseInput } from "@skolar/api";
import {
  Award, Home, Trophy, UsersRound, Plus, Trash2, X, Upload, Download, Flag,
  MoreVertical, Search, Eye, Star, FileBarChart, Pencil, ChevronLeft, ChevronRight,
  Loader2, AlertTriangle, Shuffle,
} from "lucide-react";
import { Card, PageHeader, StatCard, StatsBar } from "@principal/components/ui";
import { FormModal, ModalShell, downloadCsv } from "@principal/components/actions";
import { compareClasses } from "@principal/lib/class-order";

const inp =
  "w-full rounded-xl border border-slate-200 px-3.5 py-2.5 text-sm text-ink-800 outline-none placeholder:text-slate-400 focus:border-brand-500 focus:ring-2 focus:ring-brand-100";

type HouseColor = "blue" | "green" | "red" | "amber" | "violet" | "rose";
const COLORS: HouseColor[] = ["blue", "green", "red", "amber", "violet", "rose"];
const normColor = (c: string): HouseColor => (COLORS.includes(c as HouseColor) ? (c as HouseColor) : "blue");
const HEX = /^#[0-9a-f]{6}$/i;
/** A house's colour as a hex: one of the six, or the school's own (BUG-308). */
const hexOf = (c: string) => (HEX.test((c ?? "").trim()) ? c.trim().toLowerCase() : colorStyles[normColor(c)].hex);
/** The key two houses must not share: the colour itself, so "blue" and the #3b82f6 it is
 *  drawn in are one colour, and a hex is compared case-blind (BUG-305, round 2; the API's house_hex). */
const colorKey = (c: string) => hexOf(c).toLowerCase();
/** The school's class names, one per name across sessions, in class order: what a house can take (BUG-306). */
function classNamesOf(items: { name: string; level: number }[]): string[] {
  const seen = new Map<string, { name: string; level: number }>();
  for (const c of items) {
    const k = c.name.trim().replace(/\s+/g, " ").toLowerCase();
    if (k && !seen.has(k)) seen.set(k, { name: c.name.trim().replace(/\s+/g, " "), level: c.level });
  }
  return [...seen.values()].sort(compareClasses).map((c) => c.name);
}
const takesClass = (h: House, className: string | undefined) =>
  !h.classes?.length || h.classes.some((c) => c.trim().toLowerCase() === (className ?? "").trim().toLowerCase());

const colorStyles: Record<HouseColor, { swatch: string; text: string; bar: string; accent: string; soft: string; hex: string }> = {
  blue: { swatch: "bg-blue-500", text: "text-blue-600", bar: "bg-blue-500", accent: "border-blue-500", soft: "bg-blue-50 text-blue-600", hex: "#3b82f6" },
  green: { swatch: "bg-emerald-500", text: "text-emerald-600", bar: "bg-emerald-500", accent: "border-emerald-500", soft: "bg-emerald-50 text-emerald-600", hex: "#10b981" },
  red: { swatch: "bg-red-500", text: "text-red-600", bar: "bg-red-500", accent: "border-red-500", soft: "bg-red-50 text-red-600", hex: "#ef4444" },
  amber: { swatch: "bg-amber-500", text: "text-amber-600", bar: "bg-amber-500", accent: "border-amber-500", soft: "bg-amber-50 text-amber-600", hex: "#f59e0b" },
  violet: { swatch: "bg-brand-500", text: "text-brand-600", bar: "bg-brand-500", accent: "border-brand-500", soft: "bg-brand-50 text-brand-600", hex: "#0054F8" },
  rose: { swatch: "bg-rose-500", text: "text-rose-600", bar: "bg-rose-500", accent: "border-rose-500", soft: "bg-rose-50 text-rose-600", hex: "#f43f5e" },
};

const TABS = [
  { key: "overview", label: "Overview", icon: <Home className="h-4 w-4" /> },
  { key: "members", label: "Members", icon: <UsersRound className="h-4 w-4" /> },
] as const;
type TabKey = (typeof TABS)[number]["key"];

const errMsg = (e: unknown) =>
  e instanceof ApiClientError ? e.error.message : e instanceof Error ? e.message : "Something went wrong";

/** Minimal quoted-CSV parser → array of header-keyed records (keys lower-cased). */
function parseCsv(text: string): Record<string, string>[] {
  const rows: string[][] = [];
  let cur: string[] = [];
  let field = "";
  let inQ = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text.charAt(i);
    if (inQ) {
      if (ch === '"') {
        if (text.charAt(i + 1) === '"') { field += '"'; i++; }
        else inQ = false;
      } else field += ch;
    } else if (ch === '"') inQ = true;
    else if (ch === ",") { cur.push(field); field = ""; }
    else if (ch === "\n") { cur.push(field); rows.push(cur); cur = []; field = ""; }
    else if (ch !== "\r") field += ch;
  }
  if (field !== "" || cur.length) { cur.push(field); rows.push(cur); }
  const nonEmpty = rows.filter((r) => r.some((c) => c.trim() !== ""));
  const headerRow = nonEmpty[0];
  if (!headerRow) return [];
  const header = headerRow.map((h) => h.trim().toLowerCase());
  return nonEmpty.slice(1).map((r) => Object.fromEntries(header.map((h, i) => [h, (r[i] ?? "").trim()])));
}

export default function HousesPage() {
  const qc = useQueryClient();
  const { data, isLoading, isError, error, refetch, isFetching } = useQuery({
    queryKey: ["houses"],
    queryFn: () => api.houses(),
  });
  const houses = useMemo(() => data?.items ?? [], [data]);

  const [modal, setModal] = useState(false);
  const [editing, setEditing] = useState<House | null>(null);
  // The house whose students are being placed (BUG-310).
  const [membersOf, setMembersOf] = useState<House | null>(null);
  const [confirm, setConfirm] = useState<House | null>(null);
  const [tab, setTab] = useState<TabKey>("overview");
  const [menuId, setMenuId] = useState<string | null>(null);
  const [toast, setToast] = useState("");
  const [houseFilter, setHouseFilter] = useState("all");
  const [query, setQuery] = useState("");
  const [awardOpen, setAwardOpen] = useState(false);
  const [awardHouse, setAwardHouse] = useState<House | null>(null);
  const [viewHouse, setViewHouse] = useState<House | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);

  function flash(msg: string) { setToast(msg); window.setTimeout(() => setToast(""), Math.min(7000, 2000 + msg.length * 40)); }
  const invalidate = () => { qc.invalidateQueries({ queryKey: ["houses"] }); qc.invalidateQueries({ queryKey: ["house-members"] }); };

  const createMut = useMutation({
    mutationFn: (body: HouseInput) => api.createHouse(body),
    // A new house has no one in it: open its Students straight away, so it is
    // linked to real students rather than to a typed count (BUG-310).
    onSuccess: (h) => { invalidate(); flash("House added. Tick its students, or use Auto-assign."); setModal(false); setEditing(null); setMembersOf(h); },
    onError: (e) => flash(errMsg(e)),
  });
  // Points are awarded, never typed over: each award is recorded with its reason (BUG-310, BUG-311).
  const awardMut = useMutation({
    mutationFn: ({ id, points, reason }: { id: string; points: number; reason?: string; msg: string }) => api.awardHousePoints(id, { points, reason }),
    onSuccess: (_d, v) => { invalidate(); flash(v.msg); },
    onError: (e) => flash(errMsg(e)),
  });
  // Every enrolled student not yet in a house, into a house that takes their class, evenly.
  const autoMut = useMutation({
    mutationFn: () => api.autoAssignHouses(),
    onSuccess: (r) => { invalidate(); flash(r.message); },
    onError: (e) => flash(errMsg(e)),
  });
  const updateMut = useMutation({
    mutationFn: ({ id, body }: { id: string; body: Partial<HouseInput> }) => api.updateHouse(id, body),
    onSuccess: () => { invalidate(); flash("House updated"); setModal(false); setEditing(null); },
    onError: (e) => flash(errMsg(e)),
  });
  const deleteMut = useMutation({
    mutationFn: (id: string) => api.deleteHouse(id),
    onSuccess: () => { invalidate(); flash("House removed"); setConfirm(null); },
    onError: (e) => flash(errMsg(e)),
  });

  const totalStudents = houses.reduce((a, h) => a + h.members, 0);
  const totalPoints = houses.reduce((a, h) => a + h.points, 0);
  const leader = houses.reduce<House | null>((best, h) => (!best || h.points > best.points ? h : best), null);
  const avgPerStudent = totalStudents ? totalPoints / totalStudents : 0;
  const maxPoints = Math.max(1, ...houses.map((h) => h.points));

  const stats = [
    { label: "Total Houses", value: houses.length, note: "Active Houses" },
    { label: "Total Students", value: totalStudents.toLocaleString("en-IN"), note: "Students placed in a house" },
    { label: "Leading House", value: leader?.name ?? "—", note: `${(leader?.points ?? 0).toLocaleString("en-IN")} points` },
    { label: "Total Points", value: totalPoints.toLocaleString("en-IN"), note: "Overall points" },
    { label: "Avg. Points / Student", value: avgPerStudent.toFixed(2), note: "Overall average" },
  ];

  const leaderboard = useMemo(() => [...houses].sort((a, b) => b.points - a.points), [houses]);
  const donut = useMemo(() => {
    let acc = 0;
    return leaderboard.map((h) => {
      const pct = totalPoints ? (h.points / totalPoints) * 100 : 0;
      const seg = { h, pct, offset: acc };
      acc += pct;
      return seg;
    });
  }, [leaderboard, totalPoints]);

  const summaryRows = leaderboard.filter((h) => {
    if (houseFilter !== "all" && h.name !== houseFilter) return false;
    if (query && !h.name.toLowerCase().includes(query.toLowerCase())) return false;
    return true;
  });
  const tot = summaryRows.reduce(
    (a, h) => ({ members: a.members + h.members, senior: a.senior + h.senior, middle: a.middle + h.middle, junior: a.junior + h.junior, male: a.male + h.male, female: a.female + h.female }),
    { members: 0, senior: 0, middle: 0, junior: 0, male: 0, female: 0 },
  );
  const totAvg = tot.members ? summaryRows.reduce((a, h) => a + h.points, 0) / tot.members : 0;

  function exportHouses() {
    if (houses.length === 0) return flash("Nothing to export");
    downloadCsv(
      "house-members-summary",
      ["House", "Master", "Members", "Senior", "Middle", "Junior", "Male", "Female", "Points", "Avg Points", "Color"],
      leaderboard.map((h) => [h.name, h.master ?? "", h.members, h.senior, h.middle, h.junior, h.male, h.female, h.points, (h.members ? h.points / h.members : 0).toFixed(2), h.color]),
    );
    flash(`Exported ${houses.length} houses`);
  }

  function downloadReport() {
    if (houses.length === 0) return flash("Nothing to report");
    downloadCsv(
      "house-report",
      ["Rank", "House", "Master", "Members", "Points", "Avg Points", "Share %"],
      leaderboard.map((h, i) => [i + 1, h.name, h.master ?? "", h.members, h.points, (h.members ? h.points / h.members : 0).toFixed(2), (totalPoints ? (h.points / totalPoints) * 100 : 0).toFixed(1)]),
    );
    flash("House report downloaded");
  }

  async function importHouses(file: File) {
    try {
      const recs = parseCsv(await file.text());
      if (recs.length === 0) return flash("No rows found in file");
      const num = (v: string | undefined) => {
        const n = Number(String(v ?? "").replace(/[^0-9.-]/g, ""));
        return Number.isFinite(n) ? Math.max(0, Math.round(n)) : 0;
      };
      let created = 0, updated = 0;
      for (const r of recs) {
        const name = (r.name ?? r.house ?? "").trim();
        if (!name) continue;
        const existing = houses.find((h) => h.name.toLowerCase() === name.toLowerCase());
        const body: HouseInput = {
          name,
          color: (r.color ?? existing?.color ?? "blue").trim() || "blue",
          master: (r.master ?? existing?.master ?? "").trim(),
          // Members are the students placed in the house, not a column of the file (BUG-310).
          points: num(r.points),
        };
        if (existing) { await api.updateHouse(existing.id, body); updated++; }
        else { await api.createHouse(body); created++; }
      }
      invalidate();
      flash(created || updated ? `Imported ${created} new · updated ${updated}` : "No valid rows found");
    } catch (e) {
      flash(errMsg(e));
    }
  }

  return (
    <>
      <PageHeader title="Houses" />

      {/* KPIs (once the houses are in), with the page's actions beside them */}
      <StatsBar
        actions={
          <div className="flex items-center gap-3">
            <input ref={fileRef} type="file" accept=".csv,text/csv" className="hidden" onChange={(e) => { const f = e.target.files?.[0]; if (f) importHouses(f); e.target.value = ""; }} />
            <button data-feedback="off" onClick={() => fileRef.current?.click()} className="inline-flex h-11 items-center gap-2 rounded-xl border border-slate-200 bg-white px-4 text-sm font-semibold text-slate-700 transition hover:bg-slate-50"><Upload className="h-4 w-4" /> Import CSV</button>
            <button data-feedback="off" onClick={exportHouses} className="inline-flex h-11 items-center gap-2 rounded-xl border border-slate-200 bg-white px-4 text-sm font-semibold text-slate-700 transition hover:bg-slate-50"><Download className="h-4 w-4" /> Export</button>
            {/* What the Quick Actions card held, beside Add House (BUG-307). */}
            <button data-feedback="off" onClick={() => downloadReport()} className="inline-flex h-11 items-center gap-2 rounded-xl border border-slate-200 bg-white px-4 text-sm font-semibold text-slate-700 transition hover:bg-slate-50"><FileBarChart className="h-4 w-4" /> House Report</button>
            <button data-feedback="off" onClick={() => autoMut.mutate()} disabled={houses.length === 0 || autoMut.isPending} title="Place every enrolled student who is in no house yet, evenly, into a house that takes their class" className="inline-flex h-11 items-center gap-2 rounded-xl border border-slate-200 bg-white px-4 text-sm font-semibold text-slate-700 transition hover:bg-slate-50 disabled:opacity-50">{autoMut.isPending ? <Loader2 className="h-4 w-4 animate-spin" /> : <Shuffle className="h-4 w-4" />} Auto-assign Students</button>
            <button data-feedback="off" onClick={() => { setAwardHouse(null); setAwardOpen(true); }} disabled={houses.length === 0} className="inline-flex h-11 items-center gap-2 rounded-xl border border-slate-200 bg-white px-4 text-sm font-semibold text-slate-700 transition hover:bg-slate-50 disabled:opacity-50"><Star className="h-4 w-4" /> Award Points</button>
            <button data-feedback="off" onClick={() => { setEditing(null); setModal(true); }} className="inline-flex h-11 items-center gap-2 rounded-xl bg-gradient-to-r from-accent-400 to-accent-500 px-5 text-sm font-semibold text-white transition hover:brightness-95"><Plus className="h-4 w-4" /> Add House</button>
          </div>
        }
      >
        {!isError && !isLoading && stats.map((s) => <StatCard key={s.label} label={s.label} value={s.value} hint={s.note} />)}
      </StatsBar>

      {isError ? (
        <Card className="mt-6 flex flex-col items-center gap-3 py-16 text-center">
          <span className="grid h-12 w-12 place-items-center rounded-2xl bg-rose-50 text-rose-500"><AlertTriangle className="h-6 w-6" /></span>
          <p className="font-semibold text-ink-800">Couldn’t load houses</p>
          <p className="max-w-sm text-sm text-slate-500">{errMsg(error)}</p>
          <button data-feedback="off" onClick={() => refetch()} className="mt-1 inline-flex h-10 items-center gap-2 rounded-xl bg-gradient-to-r from-accent-400 to-accent-500 px-4 text-sm font-semibold text-white transition hover:brightness-95">Retry</button>
        </Card>
      ) : isLoading ? (
        <div className="mt-6 grid gap-5 sm:grid-cols-2 xl:grid-cols-5">
          {Array.from({ length: 5 }).map((_, i) => <Card key={i} className="h-24 animate-pulse bg-slate-50"><span className="sr-only">Loading</span></Card>)}
        </div>
      ) : (
        <>
          {/* House cards / empty state */}
          {houses.length === 0 ? (
            <Card className="mt-6 flex flex-col items-center gap-3 py-16 text-center">
              <span className="grid h-14 w-14 place-items-center rounded-2xl bg-brand-50 text-brand-600"><Flag className="h-6 w-6" /></span>
              <h2 className="text-lg font-bold text-ink-900">No houses yet</h2>
              <p className="max-w-sm text-sm text-slate-500">Create your first house to start tracking members, points and competitions.</p>
              <button data-feedback="off" onClick={() => { setEditing(null); setModal(true); }} className="mt-1 inline-flex h-11 items-center gap-2 rounded-xl bg-gradient-to-r from-accent-400 to-accent-500 px-5 text-sm font-semibold text-white transition hover:brightness-95"><Plus className="h-4 w-4" /> Add House</button>
            </Card>
          ) : (
            <div className="mt-6 grid gap-5 sm:grid-cols-2 xl:grid-cols-4">
              {houses.map((h) => {
                const hex = hexOf(h.color);
                const avg = h.members ? h.points / h.members : 0;
                return (
                  <Card key={h.id} className="relative overflow-hidden">
                    <span aria-hidden className="absolute inset-y-0 left-0 w-1" style={{ background: hex }} />
                    <div className="mb-4 flex items-start justify-between">
                      <div className="flex items-center gap-3">
                        <span className="grid h-10 w-10 shrink-0 place-items-center rounded-xl text-white" style={{ background: hex }}><Flag className="h-5 w-5" /></span>
                        <div>
                          <p className="font-semibold text-ink-900">{h.name}</p>
                          <p className="text-xs text-slate-500">House Master</p>
                          <p className="mt-0.5 text-sm font-medium text-slate-700">{h.master ?? "—"}</p>
                          <p className="mt-1 text-xs text-slate-500" title={h.classes?.length ? h.classes.join(", ") : "Every class"}>Classes: {h.classes?.length ? (h.classes.length > 3 ? `${h.classes.slice(0, 3).join(", ")} +${h.classes.length - 3}` : h.classes.join(", ")) : "All"}</p>
                        </div>
                      </div>
                      <div className="relative">
                        <button data-feedback="off" onClick={() => setMenuId(menuId === h.id ? null : h.id)} className="grid h-8 w-8 place-items-center rounded-lg text-slate-400 transition hover:bg-slate-100 hover:text-slate-700" title="Options"><MoreVertical className="h-4 w-4" /></button>
                        {menuId === h.id && (
                          <>
                            <div className="fixed inset-0 z-10" onClick={() => setMenuId(null)} />
                            <div className="absolute right-0 top-9 z-20 w-40 overflow-hidden rounded-xl border border-slate-200 bg-white py-1 shadow-lg">
                              <button data-feedback="off" onClick={() => { setMenuId(null); setEditing(h); setModal(true); }} className="flex w-full items-center gap-2 px-3 py-2 text-sm text-slate-700 hover:bg-slate-50"><Pencil className="h-4 w-4" /> Edit House</button>
                              <button data-feedback="off" onClick={() => { setMenuId(null); setMembersOf(h); }} className="flex w-full items-center gap-2 px-3 py-2 text-sm text-slate-700 hover:bg-slate-50"><UsersRound className="h-4 w-4" /> Students</button>
                              <button data-feedback="off" onClick={() => { setMenuId(null); awardMut.mutate({ id: h.id, points: 50, msg: `Awarded 50 pts to ${h.name}` }); }} className="flex w-full items-center gap-2 px-3 py-2 text-sm text-slate-700 hover:bg-slate-50"><Star className="h-4 w-4" /> Award +50 pts</button>
                              <button data-feedback="off" onClick={() => { setMenuId(null); setConfirm(h); }} className="flex w-full items-center gap-2 px-3 py-2 text-sm text-red-600 hover:bg-red-50"><Trash2 className="h-4 w-4" /> Remove</button>
                            </div>
                          </>
                        )}
                      </div>
                    </div>
                    <div className="grid grid-cols-3 gap-2 border-t border-slate-100 pt-3 text-sm">
                      <button type="button" data-feedback="off" onClick={() => setMembersOf(h)} className="text-left" title="Place students in this house"><p className="text-xs text-slate-500">Members</p><p className="font-semibold text-brand-700 underline-offset-2 hover:underline">{h.members}</p></button>
                      <div><p className="text-xs text-slate-500">Points</p><p className="font-bold" style={{ color: hex }}>{h.points.toLocaleString("en-IN")}</p></div>
                      <div><p className="text-xs text-slate-500">Avg. Points</p><p className="font-semibold" style={{ color: hex }}>{avg.toFixed(2)}</p></div>
                    </div>
                    <div className="mt-3 h-2 w-full overflow-hidden rounded-full bg-slate-100"><div className="h-full rounded-full" style={{ width: `${(h.points / maxPoints) * 100}%`, background: hex }} /></div>
                  </Card>
                );
              })}
            </div>
          )}

          {/* Main + rail */}
          <div className="mt-6">
            <div className="min-w-0">
              <div className="mb-5 flex flex-wrap gap-1 border-b border-slate-200">
                {TABS.map((t) => (
                  <button key={t.key} data-feedback="off" onClick={() => setTab(t.key)} className={`-mb-px inline-flex items-center gap-2 border-b-2 px-4 py-2.5 text-sm font-medium transition ${tab === t.key ? "border-brand-600 text-brand-700" : "border-transparent text-slate-500 hover:text-slate-700"}`}>{t.icon} {t.label}</button>
                ))}
              </div>

              {tab === "overview" && (
                <div className="space-y-6">
                  <div className="grid gap-6 lg:grid-cols-2">
                    <Card>
                      <div className="mb-4 flex items-center justify-between">
                        <div className="flex items-center gap-2"><span className="grid h-8 w-8 place-items-center rounded-lg bg-amber-50 text-amber-600"><Trophy className="h-4 w-4" /></span><h2 className="text-base font-bold text-ink-900">Points Leaderboard</h2></div>
                      </div>
                      <div className="space-y-4">
                        {leaderboard.length === 0 && <p className="py-6 text-center text-sm text-slate-400">No houses to rank yet.</p>}
                        {leaderboard.map((h, i) => {
                          const hex = hexOf(h.color);
                          return (
                            <div key={h.id} className="flex items-center gap-3">
                              <span className="w-4 text-sm font-semibold text-slate-400">{i + 1}</span>
                              <span className="grid h-6 w-6 shrink-0 place-items-center rounded-md text-white" style={{ background: hex }}><Flag className="h-3.5 w-3.5" /></span>
                              <span className="w-16 shrink-0 text-sm font-medium text-slate-700">{h.name}</span>
                              <div className="h-2.5 flex-1 overflow-hidden rounded-full bg-slate-100"><div className="h-full rounded-full" style={{ width: `${(h.points / maxPoints) * 100}%`, background: hex }} /></div>
                              <span className="w-20 shrink-0 text-right text-sm font-semibold tabular-nums text-ink-700">{h.points.toLocaleString("en-IN")} pts</span>
                            </div>
                          );
                        })}
                      </div>
                    </Card>

                    <Card>
                      <div className="mb-4 flex items-center gap-2"><span className="grid h-8 w-8 place-items-center rounded-lg bg-brand-50 text-brand-600"><Award className="h-4 w-4" /></span><h2 className="text-base font-bold text-ink-900">Points Distribution</h2></div>
                      <div className="flex items-center gap-6">
                        <Donut segments={donut} total={totalPoints} />
                        <div className="flex-1 space-y-2.5">
                          {donut.length === 0 && <p className="text-sm text-slate-400">No points recorded.</p>}
                          {donut.map(({ h, pct }) => {
                            const hex = hexOf(h.color);
                            return (
                              <div key={h.id} className="flex items-center gap-2 text-sm">
                                <span className="h-2.5 w-2.5 shrink-0 rounded-full" style={{ background: hex }} />
                                <span className="text-ink-700">{h.name}</span>
                                <span className="ml-auto font-medium tabular-nums text-slate-500">{pct.toFixed(2)}% ({h.points.toLocaleString("en-IN")})</span>
                              </div>
                            );
                          })}
                        </div>
                      </div>
                    </Card>
                  </div>
                  {/* The members table lives on the Members tab only (BUG-312). */}
                </div>
              )}

              {tab === "members" && (
                <MembersSummary rows={summaryRows} tot={tot} totAvg={totAvg} houses={houses} houseFilter={houseFilter} setHouseFilter={setHouseFilter} query={query} setQuery={setQuery} onView={setViewHouse} />
              )}
            </div>

          </div>

          <div className="mt-6 flex items-start gap-3 rounded-2xl border border-brand-100 bg-brand-50/60 px-5 py-4 text-sm text-ink-700">
            <span className="grid h-6 w-6 shrink-0 place-items-center rounded-full bg-brand-100 text-brand-600 text-xs font-bold">i</span>
            <p>Use the house system to encourage healthy competition and track student participation across activities.{isFetching ? " · syncing…" : ""}</p>
          </div>
        </>
      )}

      {membersOf && <HouseStudentsModal house={membersOf} houses={houses} onClose={() => setMembersOf(null)} onDone={(m) => { invalidate(); flash(m); }} />}
      {modal && (
        <HouseModal
          initial={editing}
          others={houses.filter((h) => h.id !== editing?.id)}
          saving={createMut.isPending || updateMut.isPending}
          onClose={() => { setModal(false); setEditing(null); }}
          onSave={(body) => (editing ? updateMut.mutate({ id: editing.id, body }) : createMut.mutate(body))}
        />
      )}
      {confirm && (
        <ConfirmDialog
          title="Remove house?"
          body={`“${confirm.name}” and its points will be permanently removed.`}
          confirmLabel="Remove"
          pending={deleteMut.isPending}
          onCancel={() => setConfirm(null)}
          onConfirm={() => deleteMut.mutate(confirm.id)}
        />
      )}

      {awardOpen && (
        <FormModal
          title="Award Points"
          subtitle="Add points to a house for an activity or achievement."
          fields={[
            { name: "house", label: "House", type: "select", options: houses.map((h) => h.name), required: true, defaultValue: awardHouse?.name ?? houses[0]?.name ?? "" },
            { name: "points", label: "Points", type: "number", required: true, placeholder: "e.g. 50" },
            { name: "reason", label: "Reason", placeholder: "e.g. Inter-House Quiz", full: true },
          ]}
          submitLabel="Award Points"
          onClose={() => { setAwardOpen(false); setAwardHouse(null); }}
          onSubmit={(v) => {
            const h = houses.find((x) => x.name === (v.house ?? ""));
            const pts = Math.max(0, Math.round(Number(v.points ?? "")));
            if (!h || !pts) return flash("Enter a valid house and points");
            if (h.points + pts > POINTS_MAX) return flash(`A house can hold at most ${POINTS_MAX.toLocaleString("en-IN")} points.`);
            awardMut.mutate({ id: h.id, points: pts, reason: v.reason ?? "", msg: `Awarded ${pts} pts to ${h.name}${v.reason ? ` · ${v.reason}` : ""}` });
            setAwardOpen(false); setAwardHouse(null);
          }}
        />
      )}

      {viewHouse && (
        <ModalShell title={viewHouse.name} subtitle={`House Master · ${viewHouse.master ?? "—"}`} onClose={() => setViewHouse(null)}>
          <div className="space-y-4 px-6 py-5">
            <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
              {[
                { l: "Members", v: viewHouse.members },
                { l: "Points", v: viewHouse.points.toLocaleString("en-IN") },
                { l: "Avg Points", v: (viewHouse.members ? viewHouse.points / viewHouse.members : 0).toFixed(2) },
                { l: "Senior (IX – XII)", v: viewHouse.senior },
                { l: "Middle (VI – VIII)", v: viewHouse.middle },
                { l: "Junior (up to V)", v: viewHouse.junior },
                { l: "Male", v: viewHouse.male },
                { l: "Female", v: viewHouse.female },
                { l: "Classes", v: viewHouse.classes?.length ? viewHouse.classes.join(", ") : "All" },
              ].map((s) => (
                <div key={s.l} className="rounded-xl border border-slate-100 bg-slate-50/60 px-3 py-2.5">
                  <p className="text-xs text-slate-500">{s.l}</p>
                  <p className="text-sm font-semibold text-ink-800">{s.v}</p>
                </div>
              ))}
            </div>
            <div className="flex items-center justify-end gap-3 border-t border-slate-100 pt-4">
              <button type="button" onClick={() => { const h = viewHouse; setViewHouse(null); setMembersOf(h); }} className="h-11 rounded-xl border border-slate-200 bg-white px-5 text-sm font-semibold text-slate-700 transition hover:bg-slate-50">Students</button>
              <button type="button" onClick={() => { const h = viewHouse; setViewHouse(null); setAwardHouse(h); setAwardOpen(true); }} className="h-11 rounded-xl border border-slate-200 bg-white px-5 text-sm font-semibold text-slate-700 transition hover:bg-slate-50">Award Points</button>
              <button type="button" onClick={() => { const h = viewHouse; setViewHouse(null); setEditing(h); setModal(true); }} className="inline-flex h-11 items-center gap-2 rounded-xl bg-gradient-to-r from-accent-400 to-accent-500 px-5 text-sm font-semibold text-white transition hover:brightness-95">Edit House</button>
            </div>
          </div>
        </ModalShell>
      )}

      {toast && <div className="fixed bottom-6 left-1/2 z-50 -translate-x-1/2 rounded-full bg-slate-900 px-5 py-2.5 text-sm font-medium text-white shadow-lg">{toast}</div>}
    </>
  );
}

function Donut({ segments, total }: { segments: { h: House; pct: number; offset: number }[]; total: number }) {
  const r = 42;
  const c = 2 * Math.PI * r;
  return (
    <div className="relative h-40 w-40 shrink-0">
      <svg viewBox="0 0 100 100" className="h-full w-full -rotate-90">
        <circle cx="50" cy="50" r={r} fill="none" stroke="#f1f5f9" strokeWidth="14" />
        {segments.map(({ h, pct, offset }) => (
          <circle key={h.id} cx="50" cy="50" r={r} fill="none" stroke={hexOf(h.color)} strokeWidth="14" strokeDasharray={`${(pct / 100) * c} ${c}`} strokeDashoffset={`${-(offset / 100) * c}`} />
        ))}
      </svg>
      <div className="absolute inset-0 grid place-items-center text-center">
        <div><p className="text-lg font-bold text-ink-900">{total.toLocaleString("en-IN")}</p><p className="text-[11px] text-slate-400">Total Points</p></div>
      </div>
    </div>
  );
}

function MembersSummary({
  rows, tot, totAvg, houses, houseFilter, setHouseFilter, query, setQuery, onView,
}: {
  rows: House[]; tot: { members: number; senior: number; middle: number; junior: number; male: number; female: number }; totAvg: number;
  houses: House[]; houseFilter: string; setHouseFilter: (v: string) => void;
  query: string; setQuery: (v: string) => void; onView: (h: House) => void;
}) {
  const PAGE_SIZE = 6;
  const [page, setPage] = useState(1);
  useEffect(() => { setPage(1); }, [houseFilter, query, rows.length]);
  const pageCount = Math.max(1, Math.ceil(rows.length / PAGE_SIZE));
  const current = Math.min(page, pageCount);
  const start = (current - 1) * PAGE_SIZE;
  const paged = rows.slice(start, start + PAGE_SIZE);
  const from = rows.length ? start + 1 : 0;
  const to = Math.min(start + PAGE_SIZE, rows.length);
  return (
    <Card className="overflow-hidden">
      <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-base font-bold text-ink-900">House Members Summary</h2>
          <p className="text-xs text-slate-500">Counted from the students placed in each house (Students on a house, or Auto-assign Students). Levels by class: junior up to Class 5, middle 6 to 8, senior 9 to 12.</p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <select value={houseFilter} onChange={(e) => setHouseFilter(e.target.value)} className="rounded-lg border border-slate-200 px-2.5 py-2 text-xs font-medium text-ink-700 outline-none focus:border-brand-500">
            <option value="all">All Houses</option>
            {houses.map((h) => <option key={h.id} value={h.name}>{h.name}</option>)}
          </select>
          <div className="relative">
            <Search className="pointer-events-none absolute left-2.5 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
            <input value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Search house…" className="w-44 rounded-lg border border-slate-200 py-2 pl-8 pr-3 text-xs text-slate-700 outline-none focus:border-brand-500 focus:ring-2 focus:ring-brand-100" />
          </div>
        </div>
      </div>

      <div className="overflow-x-auto">
        <table className="w-full min-w-[720px] text-sm">
          <thead>
            <tr className="border-b border-slate-200 text-left text-xs font-semibold uppercase tracking-wide text-slate-400">
              <th className="py-2.5 pr-4">House</th><th className="py-2.5 pr-4">Members</th><th className="py-2.5 pr-4">Senior (IX – XII)</th><th className="py-2.5 pr-4">Middle (VI – VIII)</th><th className="py-2.5 pr-4">Junior (up to V)</th><th className="py-2.5 pr-4">Male</th><th className="py-2.5 pr-4">Female</th><th className="py-2.5 pr-4">Avg. Points</th><th className="py-2.5 pr-4 text-right">Actions</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100 tabular-nums text-slate-700">
            {paged.map((h) => {
              const hex = hexOf(h.color);
              const avg = h.members ? h.points / h.members : 0;
              return (
                <tr key={h.id} className="hover:bg-slate-50/60">
                  <td className="py-3 pr-4"><span className="flex items-center gap-2 font-medium text-ink-800"><span className="h-2.5 w-2.5 rounded-full" style={{ background: hex }} /> {h.name}</span></td>
                  <td className="py-3 pr-4">{h.members}</td><td className="py-3 pr-4">{h.senior}</td><td className="py-3 pr-4">{h.middle}</td><td className="py-3 pr-4">{h.junior}</td><td className="py-3 pr-4">{h.male}</td><td className="py-3 pr-4">{h.female}</td>
                  <td className="py-3 pr-4 font-semibold text-ink-800">{avg.toFixed(2)}</td>
                  <td className="py-3 pr-4">
                    <div className="flex items-center justify-end gap-1">
                      <button data-feedback="off" onClick={() => onView(h)} className="grid h-7 w-7 place-items-center rounded-lg text-slate-400 transition hover:bg-slate-100 hover:text-slate-700" title="View"><Eye className="h-4 w-4" /></button>
                    </div>
                  </td>
                </tr>
              );
            })}
            {rows.length === 0 && <tr><td colSpan={9} className="py-8 text-center text-sm text-slate-400">No houses match.</td></tr>}
            {rows.length > 0 && (
              <tr className="border-t-2 border-slate-200 font-semibold text-ink-900">
                <td className="py-3 pr-4">Total</td><td className="py-3 pr-4">{tot.members}</td><td className="py-3 pr-4">{tot.senior}</td><td className="py-3 pr-4">{tot.middle}</td><td className="py-3 pr-4">{tot.junior}</td><td className="py-3 pr-4">{tot.male}</td><td className="py-3 pr-4">{tot.female}</td><td className="py-3 pr-4">{totAvg.toFixed(2)}</td><td className="py-3 pr-4" />
              </tr>
            )}
          </tbody>
        </table>
      </div>

      <div className="mt-4 flex flex-wrap items-center justify-between gap-3 text-sm text-slate-500">
        <p>Showing {from} to {to} of {rows.length} houses</p>
        <div className="flex items-center gap-2">
          <button data-feedback="off" onClick={() => setPage((p) => Math.max(1, p - 1))} disabled={current <= 1} className="grid h-8 w-8 place-items-center rounded-lg border border-slate-200 text-slate-400 transition hover:bg-slate-50 disabled:cursor-not-allowed disabled:opacity-40 disabled:hover:bg-transparent"><ChevronLeft className="h-4 w-4" /></button>
          <span className="grid h-8 min-w-8 place-items-center rounded-lg bg-gradient-to-r from-accent-400 to-accent-500 px-2 text-sm font-semibold text-white">{current}</span>
          <span className="text-xs text-slate-400">of {pageCount}</span>
          <button data-feedback="off" onClick={() => setPage((p) => Math.min(pageCount, p + 1))} disabled={current >= pageCount} className="grid h-8 w-8 place-items-center rounded-lg border border-slate-200 text-slate-400 transition hover:bg-slate-50 disabled:cursor-not-allowed disabled:opacity-40 disabled:hover:bg-transparent"><ChevronRight className="h-4 w-4" /></button>
        </div>
      </div>
    </Card>
  );
}

function ConfirmDialog({ title, body, confirmLabel, pending, onCancel, onConfirm }: { title: string; body: string; confirmLabel: string; pending: boolean; onCancel: () => void; onConfirm: () => void }) {
  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4" role="dialog" aria-modal="true">
      <div className="absolute inset-0 bg-slate-900/50 backdrop-blur-sm" onClick={onCancel} />
      <div className="relative z-10 w-full max-w-sm overflow-hidden rounded-2xl bg-white p-6 shadow-2xl">
        <div className="mb-3 flex items-center gap-3">
          <span className="grid h-10 w-10 shrink-0 place-items-center rounded-xl bg-rose-50 text-rose-600"><Trash2 className="h-5 w-5" /></span>
          <h2 className="text-lg font-bold text-ink-900">{title}</h2>
        </div>
        <p className="text-sm text-slate-500">{body}</p>
        <div className="mt-6 flex items-center justify-end gap-3">
          <button type="button" onClick={onCancel} className="h-10 rounded-xl border border-slate-200 bg-white px-4 text-sm font-semibold text-slate-700 transition hover:bg-slate-50">Cancel</button>
          <button type="button" onClick={onConfirm} disabled={pending} className="inline-flex h-10 items-center gap-2 rounded-xl bg-rose-600 px-4 text-sm font-semibold text-white transition hover:bg-rose-700 disabled:opacity-60">
            {pending && <Loader2 className="h-4 w-4 animate-spin" />} {confirmLabel}
          </button>
        </div>
      </div>
    </div>
  );
}

const POINTS_MAX = 1_000_000;

function HouseModal({ initial, saving, onClose, onSave, others }: { initial: House | null; saving: boolean; onClose: () => void; onSave: (b: HouseInput) => void; /** The school's other houses: one name and one colour each (BUG-305). */ others: House[] }) {
  // The house master is one of the staff, picked, not typed (BUG-303).
  const staffQ = useQuery({ queryKey: ["staff"], queryFn: () => api.staff() });
  const staffNames = (staffQ.data?.items ?? []).filter((x) => x.status !== "inactive").map((x) => `${x.first_name} ${x.last_name ?? ""}`.trim()).sort();
  const masterChoices = initial?.master && !staffNames.includes(initial.master) ? [initial.master, ...staffNames] : staffNames;
  // The school's classes, for which a house takes (BUG-306).
  const classesQ = useQuery({ queryKey: ["classes"], queryFn: () => api.classes() });
  const classNames = classNamesOf(classesQ.data?.items ?? []);
  const taken = new Map(others.map((o) => [colorKey(o.color), o.name] as const));
  const [name, setName] = useState(initial?.name ?? "");
  // One of six, or the school's own colour (BUG-308).
  const [color, setColor] = useState<string>(initial?.color && HEX.test(initial.color) ? initial.color.toLowerCase() : normColor(initial?.color ?? "blue"));
  const [master, setMaster] = useState(initial?.master ?? "");
  const [allClasses, setAllClasses] = useState(!initial?.classes?.length);
  const [picked, setPicked] = useState<string[]>(initial?.classes ?? []);
  const [error, setError] = useState("");
  // Said as soon as the colour is picked, not only on save (BUG-305, round 2).
  // A house kept on its own (older, shared) colour is not held up over it; a colour picked is checked.
  const clash = !initial || colorKey(initial.color) !== colorKey(color) ? taken.get(colorKey(color)) : undefined;
  const colourError = clash ? `A house with this colour already exists (${clash}). Choose another colour.` : "";

  function submit(e: React.FormEvent) {
    e.preventDefault();
    if (!name.trim()) return setError("House name is required.");
    if (others.some((o) => o.name.trim().toLowerCase() === name.trim().toLowerCase())) return setError(`There is already a house called ${name.trim()}.`);
    if (clash) return setError(colourError);
    if (!master.trim()) return setError("House master is required.");
    if (!allClasses && picked.length === 0) return setError("Choose the classes this house takes, or tick All classes.");
    // Members are the students placed in the house (Students), and points are
    // awarded (Award Points): neither is typed here (BUG-310, BUG-311).
    onSave({ name: name.trim(), color, master: master.trim(), classes: allClasses ? [] : classNames.filter((c) => picked.includes(c)).concat(picked.filter((c) => !classNames.includes(c))) });
  }

  return (
    <div className="fixed inset-0 top-[var(--top-h,0px)] left-[var(--nav-w,0px)] z-50 flex" role="dialog" aria-modal="true">
      <div className="absolute inset-0 bg-slate-900/50 backdrop-blur-sm" onClick={onClose} />
      <form onSubmit={submit} className="relative z-10 h-full w-full overflow-y-auto bg-white shadow-2xl">
        <div className="flex items-start justify-between border-b border-slate-100 px-6 py-5">
          <div>
            <h2 className="text-lg font-bold text-ink-900">{initial ? "Edit House" : "Add House"}</h2>
            <p className="mt-0.5 text-sm text-slate-500">{initial ? "Update this house’s details." : "Create a new house in the school system."}</p>
          </div>
          <button type="button" onClick={onClose} className="grid h-9 w-9 place-items-center rounded-lg text-slate-400 transition hover:bg-slate-100 hover:text-slate-700"><X className="h-5 w-5" /></button>
        </div>
        <div className="space-y-4 px-6 py-5">
          <div>
            <label className="mb-1.5 block text-xs font-medium text-slate-500">House Name <span className="text-red-500">*</span></label>
            <input autoFocus value={name} onChange={(e) => { setName(e.target.value); setError(""); }} placeholder="e.g. Satpura" className={inp} />
          </div>
          <div>
            <label className="mb-1.5 block text-xs font-medium text-slate-500">Color <span className="text-red-500">*</span></label>
            <div className="flex flex-wrap gap-2.5">
              {COLORS.map((c) => {
                const owner = taken.get(colorKey(c));
                return (
                  <button key={c} type="button" data-feedback="off" aria-pressed={color === c} onClick={() => { setColor(c); setError(""); }} className={`relative h-9 w-9 rounded-xl ${colorStyles[c].swatch} ring-offset-2 transition ${owner ? "opacity-40" : ""} ${color === c ? "ring-2 ring-slate-400" : "hover:opacity-80"}`} title={owner ? `${c}: already ${owner}'s colour` : c}>
                    {owner && <X aria-hidden className="absolute inset-0 m-auto h-4 w-4 text-white" />}
                  </button>
                );
              })}
              <label title="Pick your own colour" className={`relative grid h-9 w-9 cursor-pointer place-items-center overflow-hidden rounded-xl border border-dashed border-slate-300 ring-offset-2 ${HEX.test(color) ? "ring-2 ring-slate-400" : ""}`} style={HEX.test(color) ? { background: color } : undefined}>
                {!HEX.test(color) && <Plus className="h-4 w-4 text-slate-400" />}
                <input type="color" aria-label="Custom colour" value={HEX.test(color) ? color : "#0a55eb"} onChange={(e) => { setColor(e.target.value.toLowerCase()); setError(""); }} className="absolute inset-0 cursor-pointer opacity-0" />
              </label>
            </div>
            {colourError && <p role="alert" className="mt-1.5 text-xs font-medium text-red-600">{colourError}</p>}
          </div>
          <div>
            <label className="mb-1.5 block text-xs font-medium text-slate-500">House Master <span className="text-red-500">*</span></label>
            <select value={master} onChange={(e) => { setMaster(e.target.value); setError(""); }} className={inp}>
              <option value="">{staffQ.isLoading ? "Loading staff…" : masterChoices.length ? "Choose a member of staff" : "No staff yet: add them in Staff"}</option>
              {masterChoices.map((n) => <option key={n} value={n}>{n}</option>)}
            </select>
          </div>
          {/* Which classes the house takes (BUG-306). */}
          <div>
            <label className="mb-1.5 block text-xs font-medium text-slate-500">Classes Included <span className="text-red-500">*</span></label>
            <label className="mb-2 flex cursor-pointer items-center gap-2 text-sm text-slate-700">
              <input type="checkbox" checked={allClasses} onChange={(e) => { setAllClasses(e.target.checked); setError(""); }} className="h-4 w-4 rounded border-slate-300" />
              All classes
            </label>
            {!allClasses && (classesQ.isLoading ? (
              <p className="flex items-center gap-2 text-sm text-slate-400"><Loader2 className="h-4 w-4 animate-spin" /> Loading classes…</p>
            ) : classNames.length === 0 ? (
              <p className="text-sm text-slate-500">No classes yet: add them in Academics, then choose them here.</p>
            ) : (
              <div className="flex flex-wrap gap-2">
                {classNames.map((c) => {
                  const on = picked.includes(c);
                  return (
                    <button key={c} type="button" data-feedback="off" aria-pressed={on} onClick={() => { setPicked(on ? picked.filter((x) => x !== c) : [...picked, c]); setError(""); }} className={`rounded-lg px-3 py-1.5 text-sm font-medium transition ${on ? "bg-brand-600 text-white" : "border border-slate-200 text-ink-700 hover:bg-slate-50"}`}>{c}</button>
                  );
                })}
              </div>
            ))}
          </div>
          <div className="grid gap-3 sm:grid-cols-2">
            <div className="rounded-xl border border-slate-100 bg-slate-50/60 px-3 py-2.5">
              <p className="text-xs text-slate-500">Members</p>
              <p className="text-sm font-semibold text-ink-800">{initial ? initial.members : 0}</p>
              <p className="mt-0.5 text-[11px] text-slate-400">The students placed in the house: Students on the house, or Auto-assign Students.</p>
            </div>
            <div className="rounded-xl border border-slate-100 bg-slate-50/60 px-3 py-2.5">
              <p className="text-xs text-slate-500">Points</p>
              <p className="text-sm font-semibold text-ink-800">{(initial?.points ?? 0).toLocaleString("en-IN")}</p>
              <p className="mt-0.5 text-[11px] text-slate-400">Added with Award Points, each award with its reason.</p>
            </div>
          </div>
          {error && <p className="text-sm font-medium text-red-600">{error}</p>}
        </div>
        <div className="flex items-center justify-end gap-3 border-t border-slate-100 px-6 py-4">
          <button type="button" onClick={onClose} className="h-11 rounded-xl border border-slate-200 bg-white px-5 text-sm font-semibold text-slate-700 transition hover:bg-slate-50">Cancel</button>
          <button type="submit" disabled={saving || !!clash} className="inline-flex h-11 items-center gap-2 rounded-xl bg-gradient-to-r from-accent-400 to-accent-500 px-5 text-sm font-semibold text-white transition hover:brightness-95 disabled:opacity-60">
            {saving && <Loader2 className="h-4 w-4 animate-spin" />}{initial ? "Save Changes" : "Add House"}
          </button>
        </div>
      </form>
    </div>
  );
}

/**
 * Place students in a house (BUG-306, BUG-309, BUG-310). Pick a section, tick
 * who belongs to this house; a student ticked here leaves any other house.
 */
function HouseStudentsModal({ house, houses, onClose, onDone }: { house: House; houses: House[]; onClose: () => void; onDone: (m: string) => void }) {
  const classesQ = useQuery({ queryKey: ["classes"], queryFn: () => api.classes() });
  const sectionsQ = useQuery({ queryKey: ["sections"], queryFn: () => api.sections() });
  const studentsQ = useQuery({ queryKey: ["students", "all"], queryFn: () => fetchAllPages((l, o) => api.studentsPage(l, o)) });
  // Who is in which house now, across all houses, so a student shows where they are.
  const membersQ = useQuery({
    queryKey: ["house-members", houses.map((h) => h.id).join(",")],
    queryFn: async () => {
      const m = new Map<string, string>();
      for (const h of houses) for (const x of await api.houseMembers(h.id)) m.set(x.student_id, h.id);
      return m;
    },
  });
  const [sectionId, setSectionId] = useState("");
  const [picked, setPicked] = useState<Record<string, boolean>>({});
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const className = new Map((classesQ.data?.items ?? []).map((c) => [c.id, c.name] as const));
  // Only the sections of the classes this house takes (BUG-306), in the order
  // /sections returns them: class teaching order (Nursery, LKG, UKG, Class 1 … 12),
  // then section. A text sort put Class 10 before Class 2 (Teacher BUG-005).
  const sections = (sectionsQ.data?.items ?? []).filter((x) => takesClass(house, className.get(x.class_id))).map((x) => ({ id: x.id, label: `${className.get(x.class_id) ?? ""} ${x.name}`.trim() }));
  const roster = (studentsQ.data?.items ?? []).filter((x) => x.section_id === sectionId && x.status !== "inactive");
  const where = membersQ.data ?? new Map<string, string>();
  const houseName = new Map(houses.map((h) => [h.id, h.name] as const));
  const inHouse = (id: string) => picked[id] ?? where.get(id) === house.id;

  async function save() {
    const add = roster.filter((x) => inHouse(x.id) && where.get(x.id) !== house.id).map((x) => x.id);
    const remove = roster.filter((x) => !inHouse(x.id) && where.get(x.id) === house.id).map((x) => x.id);
    if (!add.length && !remove.length) return onClose();
    setBusy(true); setErr("");
    try {
      const r = await api.setHouseMembers(house.id, { add, remove });
      onDone(r.message);
      onClose();
    } catch (e) {
      setErr(errMsg(e));
    } finally {
      setBusy(false);
    }
  }

  return (
    <ModalShell title={`${house.name}: students`} subtitle={house.classes?.length ? `Takes ${house.classes.join(", ")}. Choose a section and tick the students in this house.` : "Choose a section and tick the students in this house."} onClose={onClose}>
      <div className="space-y-4">
        <select value={sectionId} onChange={(e) => { setSectionId(e.target.value); setPicked({}); }} className={inp}>
          <option value="">{sectionsQ.isLoading ? "Loading sections…" : sections.length ? "Choose a section" : "No sections in the classes this house takes"}</option>
          {sections.map((x) => <option key={x.id} value={x.id}>{x.label}</option>)}
        </select>
        {sectionId && (studentsQ.isLoading || membersQ.isLoading ? (
          <p className="flex items-center gap-2 text-sm text-slate-400"><Loader2 className="h-4 w-4 animate-spin" /> Loading students…</p>
        ) : roster.length === 0 ? (
          <p className="text-sm text-slate-500">No students in this section.</p>
        ) : (
          <div className="max-h-[50vh] divide-y divide-slate-100 overflow-y-auto rounded-xl border border-slate-100">
            <label className="flex cursor-pointer items-center gap-3 bg-slate-50/60 px-3 py-2.5 text-sm font-medium text-slate-700">
              <input type="checkbox" checked={roster.every((x) => inHouse(x.id))} onChange={(e) => setPicked({ ...picked, ...Object.fromEntries(roster.map((x) => [x.id, e.target.checked])) })} className="h-4 w-4 rounded border-slate-300" />
              Tick all {roster.length} in this section
            </label>
            {roster.map((x) => {
              const other = where.get(x.id) && where.get(x.id) !== house.id ? houseName.get(where.get(x.id)!) : null;
              return (
                <label key={x.id} className="flex cursor-pointer items-center gap-3 px-3 py-2.5 text-sm hover:bg-slate-50">
                  <input type="checkbox" checked={inHouse(x.id)} onChange={(e) => setPicked({ ...picked, [x.id]: e.target.checked })} className="h-4 w-4 rounded border-slate-300" />
                  <span className="flex-1 text-ink-800">{x.first_name} {x.last_name ?? ""}{x.admission_no ? <span className="text-xs text-slate-400"> · {x.admission_no}</span> : null}</span>
                  {other && !inHouse(x.id) && <span className="text-xs text-slate-400">in {other}</span>}
                  {other && inHouse(x.id) && <span className="text-xs text-amber-600">moves from {other}</span>}
                </label>
              );
            })}
          </div>
        ))}
        {err && <p className="text-sm text-red-600">{err}</p>}
        <div className="flex justify-end gap-2">
          <button type="button" onClick={onClose} className="h-10 rounded-xl border border-slate-200 bg-white px-4 text-sm font-semibold text-slate-700 hover:bg-slate-50">Cancel</button>
          <button type="button" disabled={busy || !sectionId} onClick={() => void save()} className="inline-flex h-10 items-center gap-2 rounded-xl bg-gradient-to-r from-accent-400 to-accent-500 px-4 text-sm font-semibold text-white disabled:opacity-60">{busy && <Loader2 className="h-4 w-4 animate-spin" />} Save</button>
        </div>
      </div>
    </ModalShell>
  );
}
