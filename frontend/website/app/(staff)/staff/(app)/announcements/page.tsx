"use client";

import { useEffect, useMemo, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  CheckCircle2, ChevronDown, Clock, Globe, Megaphone, MoreVertical,
  Pencil, Pin, Send, Trash2, Users, X,
} from "lucide-react";
import { api, apiFetch, fetchAllPages, type Announcement, type Page } from "@skolar/api";
import { BulkActionBar, BulkDeleteButton, BulkDeleteDialog, FilterBar, FilterSearch, FilterSelect, NoticeBody, Pager, SelectCheckbox, noticePlainText, useBulkSelection } from "@skolar/ui";
import { Card } from "@staff/components/ui";
import { ConfirmModal, Toast, useToast } from "@staff/components/actions";
import { useAuth } from "@staff/lib/auth";
import { bulkMessage, deleteEach } from "@staff/lib/bulk";

// UI audience label → API { audience_type, audience_value }. The backend fans a
// notification out to exactly this audience (see notifications bell).
const AUDIENCES = ["School-wide", "Students", "Parents", "Staff"] as const;
type AudienceLabel = (typeof AUDIENCES)[number];
const AUDIENCE_API: Record<AudienceLabel, { audience_type: string; audience_value?: string }> = {
  "School-wide": { audience_type: "school" },
  Students: { audience_type: "role", audience_value: "student" },
  Parents: { audience_type: "role", audience_value: "parent" },
  Staff: { audience_type: "role", audience_value: "staff" },
};
const ROLE_LABEL: Record<string, AudienceLabel> = { student: "Students", parent: "Parents", staff: "Staff", teacher: "Staff" };

function audienceOf(a: Announcement): AudienceLabel | string {
  if (a.audience_type === "school") return "School-wide";
  // One notice can be for several roles, "student,parent" (sheet round 11, BUG-157).
  const roles = (a.audience_value ?? "").split(",").map((r) => r.trim()).filter(Boolean);
  if (roles.length > 1) return Array.from(new Set(roles.map((r) => ROLE_LABEL[r] ?? r))).join(", ");
  return ROLE_LABEL[a.audience_value ?? ""] ?? (a.audience_value ?? "Custom");
}
const audienceIcon = (label: string) =>
  label === "School-wide" ? <Globe className="h-4 w-4 text-slate-400" /> : <Users className="h-4 w-4 text-slate-400" />;

/** Where a notice sits against its display window today. */
type Window = "active" | "scheduled" | "expired";
function windowOf(a: Announcement, today: string): Window {
  if (a.starts_on && a.starts_on.slice(0, 10) > today) return "scheduled";
  if (a.ends_on && a.ends_on.slice(0, 10) < today) return "expired";
  return "active";
}
const WINDOW_OPTIONS = [
  { value: "active", label: "Active" },
  { value: "scheduled", label: "Scheduled" },
  { value: "expired", label: "Expired" },
];

function fmtDate(iso: string): string {
  try { return new Date(iso).toLocaleDateString("en-GB", { day: "2-digit", month: "short", year: "numeric" }); }
  catch { return "—"; }
}

function Dropdown({ label, value, options, onChange, icon }: { label: string; value: string; options: readonly string[]; onChange: (v: string) => void; icon?: React.ReactNode }) {
  const [open, setOpen] = useState(false);
  return (
    <div>
      <label className="mb-1.5 block text-xs font-medium text-slate-500">{label}</label>
      <div className="relative">
        <button type="button" onClick={() => setOpen((o) => !o)} className="inline-flex h-11 w-full items-center justify-between rounded-xl border border-slate-200 bg-white px-3 text-sm text-ink-700 hover:bg-slate-50">
          <span className="flex items-center gap-2">{icon}{value}</span>
          <ChevronDown className="h-4 w-4 text-slate-400" />
        </button>
        {open && (
          <>
            <div className="fixed inset-0 z-10" onClick={() => setOpen(false)} />
            <div className="absolute left-0 right-0 z-20 mt-1 rounded-xl border border-slate-200 bg-white py-1 shadow-lg">
              {options.map((o) => (
                <button type="button" key={o} onClick={() => { onChange(o); setOpen(false); }} className={`block w-full px-3 py-2 text-left text-sm hover:bg-slate-50 ${o === value ? "font-semibold text-brand-600" : "text-ink-700"}`}>{o}</button>
              ))}
            </div>
          </>
        )}
      </div>
    </div>
  );
}

export default function AnnouncementsPage() {
  const [toast, notify] = useToast();
  const qc = useQueryClient();

  // Every notice, not the first 100 — the API pages at 100.
  const listQ = useQuery({
    queryKey: ["announcements", "all"],
    queryFn: () => fetchAllPages((limit, offset) => apiFetch<Page<Announcement>>(`/api/comm/announcements?limit=${limit}&offset=${offset}`)),
  });
  const items: Announcement[] = useMemo(() => listQ.data?.items ?? [], [listQ.data]);
  // The API lets only a notice's author edit or delete it (a teacher is never an
  // admin there), so those controls appear on the teacher's own notices only.
  const myUserId = useAuth().user?.id ?? null;
  const isMine = (a: Announcement) => !!myUserId && String(a.author_id) === String(myUserId);

  // ---- Filters ----
  const today = new Date().toISOString().slice(0, 10);
  const [q, setQ] = useState("");
  const [fAudience, setFAudience] = useState("");
  const [fWindow, setFWindow] = useState("");
  const [fAuthor, setFAuthor] = useState("");
  const audienceOptions = useMemo(
    () => Array.from(new Set(items.map((a) => String(audienceOf(a))))).map((v) => ({ value: v, label: v })),
    [items],
  );
  const filtered = useMemo(() => items.filter((a) =>
    (!q || `${a.title} ${noticePlainText(a.body)}`.toLowerCase().includes(q.toLowerCase())) &&
    (!fAudience || audienceOf(a) === fAudience) &&
    (!fWindow || windowOf(a, today) === fWindow) &&
    (!fAuthor || (fAuthor === "mine") === isMine(a)),
  // eslint-disable-next-line react-hooks/exhaustive-deps
  ), [items, q, fAudience, fWindow, fAuthor, today, myUserId]);
  const activeFilters = [q, fAudience, fWindow, fAuthor].filter(Boolean).length;
  const clearFilters = () => { setQ(""); setFAudience(""); setFWindow(""); setFAuthor(""); };

  const PER = 20;
  const filterKey = [q, fAudience, fWindow, fAuthor].join("|");
  const [offset, setOffset] = useState(0);
  useEffect(() => setOffset(0), [filterKey]);
  const visible = filtered.slice(offset, offset + PER);
  const ownFiltered = filtered.filter(isMine);
  const selection = useBulkSelection(visible.filter(isMine).map((a) => a.id), filterKey);
  const [bulkOpen, setBulkOpen] = useState(false);
  const [bulkBusy, setBulkBusy] = useState(false);
  async function runBulkDelete() {
    const ids = selection.allMatching ? ownFiltered.map((a) => a.id) : selection.ids;
    setBulkBusy(true);
    const r = await deleteEach(ids, (id) => api.deleteAnnouncement(id));
    setBulkBusy(false); setBulkOpen(false); selection.clear();
    qc.invalidateQueries({ queryKey: ["announcements"] });
    notify(bulkMessage(r.done === 1 ? "announcement" : "announcements", r));
  }

  const [cTitle, setCTitle] = useState("");
  const [cBody, setCBody] = useState("");
  const [cAudience, setCAudience] = useState<AudienceLabel>("School-wide");
  const [cPin, setCPin] = useState(false);
  const [menuOpen, setMenuOpen] = useState<string | null>(null);
  const [delId, setDelId] = useState<string | null>(null);

  const post = useMutation({
    mutationFn: () => api.postAnnouncement({
      title: cTitle.trim(), body: cBody.trim() || cTitle.trim(),
      ...AUDIENCE_API[cAudience], is_pinned: cPin,
    }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["announcements"] });
      setCTitle(""); setCBody(""); setCPin(false);
      notify("Announcement posted — notification sent to the audience ✓");
    },
    onError: () => notify("Could not post the announcement. Please try again."),
  });

  /*  Editing, which the row menu never offered.
   *
   *  The menu held exactly one item, Delete, and the compose form only ever
   *  creates — so a notice posted with a typo, or one whose date needed
   *  correcting, could only be deleted (a dialog warning it "will disappear
   *  from the portals it was posted to") and posted again, ringing a second
   *  bell for every recipient. The PATCH behind this already worked; nothing
   *  called it.  */
  const [editing, setEditing] = useState<Announcement | null>(null);
  const [eTitle, setETitle] = useState("");
  const [eBody, setEBody] = useState("");
  const [ePin, setEPin] = useState(false);

  function openEdit(a: Announcement) {
    setEditing(a);
    setETitle(a.title);
    setEBody(a.body ?? "");
    setEPin(!!a.is_pinned);
    setMenuOpen(null);
  }

  const edit = useMutation({
    mutationFn: () => api.updateAnnouncement(editing!.id, {
      title: eTitle.trim(),
      body: eBody.trim() || eTitle.trim(),
      is_pinned: ePin,
    }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["announcements"] });
      setEditing(null);
      // No second bell: editing corrects a notice people have already been
      // told about, so it updates in place rather than announcing itself again.
      notify("Announcement updated ✓");
    },
    onError: (e: Error) => notify(e.message || "Could not save the change."),
  });

  const del = useMutation({
    mutationFn: (id: string) => api.deleteAnnouncement(id),
    onSuccess: () => { qc.invalidateQueries({ queryKey: ["announcements"] }); notify("Announcement deleted"); },
    onError: () => notify("Could not delete."),
  });

  const stats = useMemo(() => {
    const now = Date.now();
    const week = items.filter((a) => now - new Date(a.created_at).getTime() < 7 * 864e5).length;
    const pinned = items.filter((a) => a.is_pinned).length;
    const audiences = new Set(items.map((a) => audienceOf(a))).size;
    return { total: items.length, week, pinned, audiences };
  }, [items]);

  const kpis = [
    { label: "Total Announcements", value: stats.total, note: "All time", icon: <Megaphone className="h-6 w-6" />, tile: "bg-brand-50 text-brand-600" },
    { label: "This Week", value: stats.week, note: "Last 7 days", icon: <Clock className="h-6 w-6" />, tile: "bg-emerald-50 text-emerald-600" },
    { label: "Pinned", value: stats.pinned, note: "Pinned to top", icon: <Pin className="h-6 w-6" />, tile: "bg-rose-50 text-rose-600" },
    { label: "Audiences", value: stats.audiences, note: "Distinct targets", icon: <Users className="h-6 w-6" />, tile: "bg-blue-50 text-blue-600" },
  ];

  const pinned = items.filter((a) => a.is_pinned);

  function submit() {
    if (!cTitle.trim()) return notify("Please enter a title");
    post.mutate();
  }

  return (
    <>
      <div className="mb-6">
        <h1 className="text-2xl font-bold tracking-tight text-ink-900">Announcements</h1>
        <p className="mt-1 text-sm text-slate-500">Broadcast a notice to the whole school or a specific role — recipients get a 🔔 notification instantly.</p>
      </div>

      {/* KPIs */}
      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        {kpis.map((k) => (
          <Card key={k.label} className="flex items-center gap-4">
            <span className={`grid h-12 w-12 shrink-0 place-items-center rounded-xl ${k.tile}`}>{k.icon}</span>
            <div>
              <p className="text-xs font-medium text-slate-500">{k.label}</p>
              <p className="text-2xl font-bold text-ink-900">{k.value}</p>
              <p className="text-xs text-slate-400">{k.note}</p>
            </div>
          </Card>
        ))}
      </div>

      <div className="mt-6 grid gap-6 xl:grid-cols-3">
        <div className="min-w-0 space-y-6 xl:col-span-2">
          {/* Composer */}
          <Card>
            <h2 className="mb-4 font-semibold text-ink-900">Create Announcement</h2>
            <div className="space-y-4">
              <div className="relative">
                <input value={cTitle} onChange={(e) => setCTitle(e.target.value)} maxLength={100} placeholder="Enter announcement title..." className="h-11 w-full rounded-xl border border-slate-200 bg-white px-4 pr-14 text-sm text-slate-700 placeholder:text-slate-400 focus:border-brand-400 focus:outline-none focus:ring-2 focus:ring-brand-100" />
                <span className="pointer-events-none absolute right-4 top-1/2 -translate-y-1/2 text-xs text-slate-400">{cTitle.length}/100</span>
              </div>
              <div className="relative">
                <textarea value={cBody} onChange={(e) => setCBody(e.target.value)} maxLength={2000} rows={4} placeholder="Write your announcement..." className="w-full rounded-xl border border-slate-200 bg-white px-4 py-3 text-sm text-slate-700 placeholder:text-slate-400 focus:border-brand-400 focus:outline-none focus:ring-2 focus:ring-brand-100" />
                <span className="pointer-events-none absolute bottom-3 right-4 text-xs text-slate-400">{cBody.length}/2000</span>
              </div>
              <div className="grid gap-3 sm:grid-cols-2">
                <Dropdown label="Audience" value={cAudience} options={AUDIENCES} onChange={(v) => setCAudience(v as AudienceLabel)} icon={<Globe className="h-4 w-4 text-slate-400" />} />
                <label className="flex items-end gap-2 pb-2.5 text-sm text-slate-700">
                  <input type="checkbox" checked={cPin} onChange={(e) => setCPin(e.target.checked)} className="h-4 w-4 rounded border-slate-300 text-brand-600" />
                  <span className="flex items-center gap-1"><Pin className="h-3.5 w-3.5 text-rose-500" /> Pin to top</span>
                </label>
              </div>
              <div className="flex items-center justify-end">
                <button onClick={submit} disabled={post.isPending} className="inline-flex h-10 items-center gap-2 rounded-xl bg-gradient-to-r from-accent-400 to-accent-500 px-4 text-sm font-semibold text-white transition hover:brightness-95 disabled:opacity-60">
                  <Send className="h-4 w-4" /> {post.isPending ? "Posting…" : "Post Announcement"}
                </button>
              </div>
            </div>
          </Card>

          {/* Recent Announcements */}
          <Card className="p-0">
            <div className="space-y-3 p-5 pb-3">
              <h2 className="font-semibold text-ink-900">Recent Announcements</h2>
              <FilterBar active={activeFilters} onClear={clearFilters}>
                <FilterSearch value={q} onChange={setQ} placeholder="Search announcements" />
                <FilterSelect label="Audience" value={fAudience} onChange={setFAudience} options={audienceOptions} />
                <FilterSelect label="Status" value={fWindow} onChange={setFWindow} options={WINDOW_OPTIONS} />
                <FilterSelect label="Posted by" value={fAuthor} onChange={setFAuthor} options={[{ value: "mine", label: "Me" }, { value: "others", label: "Others" }]} />
              </FilterBar>
              <BulkActionBar selection={selection} total={ownFiltered.length} noun="announcements">
                <BulkDeleteButton onClick={() => setBulkOpen(true)} />
              </BulkActionBar>
            </div>
            {listQ.isLoading ? (
              <p className="px-5 py-10 text-center text-sm text-slate-400">Loading…</p>
            ) : listQ.isError ? (
              <p className="px-5 py-10 text-center text-sm text-rose-500">Could not load announcements.</p>
            ) : items.length === 0 ? (
              <p className="flex flex-col items-center gap-2 px-5 py-12 text-center text-sm text-slate-400"><Megaphone className="h-6 w-6 text-slate-300" /> No announcements yet — post the first one above.</p>
            ) : filtered.length === 0 ? (
              <p className="px-5 py-12 text-center text-sm text-slate-400">No announcement matches these filters.</p>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full min-w-[640px] text-sm">
                  <thead>
                    <tr className="border-y border-slate-100 text-left text-xs font-semibold uppercase tracking-wide text-slate-400">
                      <th className="w-10 py-2.5 pl-5">
                        {visible.some(isMine) && (
                          <SelectCheckbox checked={selection.pageState === "all"} indeterminate={selection.pageState === "some"} onChange={selection.togglePage} label="Select every announcement of yours on this page" />
                        )}
                      </th>
                      <th className="py-2.5 pr-4">Title</th>
                      <th className="py-2.5 pr-4">Audience</th>
                      <th className="py-2.5 pr-4">Date</th>
                      <th className="py-2.5 pr-4"></th>
                      <th className="py-2.5 pr-5"></th>
                    </tr>
                  </thead>
                  <tbody>
                    {visible.map((a) => {
                      const aud = audienceOf(a);
                      const win = windowOf(a, today);
                      return (
                        <tr key={a.id} className="border-b border-slate-50 last:border-0 hover:bg-slate-50/50">
                          <td className="py-3.5 pl-5">
                            {isMine(a) && <SelectCheckbox checked={selection.isSelected(a.id)} onChange={() => selection.toggle(a.id)} label={`Select ${a.title}`} />}
                          </td>
                          <td className="py-3.5 pr-4">
                            <div className="flex items-center gap-2.5">
                              <span className="grid h-8 w-8 shrink-0 place-items-center rounded-lg bg-brand-100 text-brand-600"><Megaphone className="h-4 w-4" /></span>
                              <div className="min-w-0">
                                <span className="block font-semibold text-ink-800">{a.title}</span>
                                {a.body && a.body !== a.title && <NoticeBody body={a.body} inline className="block max-w-md truncate text-xs text-slate-400" />}
                              </div>
                            </div>
                          </td>
                          <td className="py-3.5 pr-4"><span className="flex items-center gap-1.5 text-ink-700">{audienceIcon(aud)}{aud}</span></td>
                          <td className="py-3.5 pr-4 text-ink-700">{fmtDate(a.created_at)}</td>
                          <td className="py-3.5 pr-4">
                            <div className="flex flex-wrap gap-1">
                              {a.is_pinned && <span className="inline-flex items-center gap-1 rounded-full bg-rose-50 px-2 py-0.5 text-xs font-semibold text-rose-600"><Pin className="h-3 w-3" /> Pinned</span>}
                              {win !== "active" && <span className={`rounded-full px-2 py-0.5 text-xs font-semibold ${win === "expired" ? "bg-slate-100 text-slate-500" : "bg-blue-50 text-blue-700"}`}>{win === "expired" ? "Expired" : "Scheduled"}</span>}
                            </div>
                          </td>
                          <td className="py-3.5 pr-5">
                            {isMine(a) && <div className="relative">
                              <button onClick={() => setMenuOpen(menuOpen === a.id ? null : a.id)} className="text-slate-300 hover:text-slate-500"><MoreVertical className="h-4 w-4" /></button>
                              {menuOpen === a.id && (
                                <>
                                  <div className="fixed inset-0 z-10" onClick={() => setMenuOpen(null)} />
                                  <div className="absolute right-0 z-20 mt-1 w-32 rounded-xl border border-slate-200 bg-white py-1 shadow-lg">
                                    <button onClick={() => openEdit(a)} className="flex w-full items-center gap-2 px-3 py-2 text-left text-sm text-ink-700 hover:bg-slate-50"><Pencil className="h-4 w-4" /> Edit</button>
                                    <button onClick={() => { setDelId(a.id); setMenuOpen(null); }} className="flex w-full items-center gap-2 px-3 py-2 text-left text-sm text-rose-600 hover:bg-rose-50"><Trash2 className="h-4 w-4" /> Delete</button>
                                  </div>
                                </>
                              )}
                            </div>}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
                <Pager offset={offset} limit={PER} total={filtered.length} onOffset={setOffset} />
              </div>
            )}
          </Card>
        </div>

        {/* Right column */}
        <div className="space-y-6">
          <Card>
            <h2 className="mb-4 font-semibold text-ink-900">Pinned Notices</h2>
            <div className="space-y-3">
              {pinned.length === 0 ? (
                <p className="text-sm text-slate-400">No pinned notices yet. Tick “Pin to top” when posting.</p>
              ) : pinned.map((p) => (
                <div key={p.id} className="flex items-center gap-2.5">
                  <Pin className="h-4 w-4 shrink-0 text-rose-500" />
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-sm font-medium text-ink-800">{p.title}</p>
                    <p className="text-xs text-slate-400">{audienceOf(p)}</p>
                  </div>
                  <span className="shrink-0 text-xs text-slate-400">{fmtDate(p.created_at)}</span>
                </div>
              ))}
            </div>
          </Card>

          <Card className="bg-gradient-to-br from-brand-50 to-brand-50">
            <div className="flex items-start gap-3">
              <span className="grid h-10 w-10 shrink-0 place-items-center rounded-xl bg-white/70 text-brand-600"><CheckCircle2 className="h-5 w-5" /></span>
              <div>
                <h2 className="font-semibold text-ink-900">Notifications are automatic</h2>
                <p className="mt-1 text-xs text-ink-700">Every announcement you post rings the 🔔 bell for its audience — students, parents or staff — the moment it goes live.</p>
              </div>
            </div>
          </Card>
        </div>
      </div>

      {delId != null && (
        <ConfirmModal
          title="Delete announcement"
          message="Remove this announcement? It will disappear from the portals it was posted to."
          confirmLabel="Delete"
          tone="danger"
          onClose={() => setDelId(null)}
          onConfirm={() => { del.mutate(delId); setDelId(null); }}
        />
      )}

      {editing && (
        <div className="fixed inset-0 z-50 grid place-items-center bg-slate-900/40 p-4" onClick={() => setEditing(null)}>
          <div className="w-full max-w-lg rounded-2xl bg-white shadow-xl" onClick={(e) => e.stopPropagation()}>
            <div className="flex items-center justify-between border-b border-slate-100 px-5 py-4">
              <div>
                <h3 className="text-base font-bold text-ink-900">Edit announcement</h3>
                <p className="text-xs text-slate-500">Corrects the notice in place — nobody is notified a second time.</p>
              </div>
              <button onClick={() => setEditing(null)} className="grid h-8 w-8 place-items-center rounded-lg text-slate-400 hover:bg-slate-100"><X className="h-4 w-4" /></button>
            </div>
            <div className="space-y-4 px-5 py-5">
              <div>
                <label className="mb-1.5 block text-sm font-semibold text-slate-700">Title</label>
                <input
                  autoFocus
                  value={eTitle}
                  onChange={(e) => setETitle(e.target.value)}
                  className="h-11 w-full rounded-xl border border-slate-200 px-3.5 text-sm outline-none focus:border-brand-500 focus:ring-2 focus:ring-brand-100"
                />
              </div>
              <div>
                <label className="mb-1.5 block text-sm font-semibold text-slate-700">Message</label>
                <textarea
                  rows={4}
                  value={eBody}
                  onChange={(e) => setEBody(e.target.value)}
                  className="w-full rounded-xl border border-slate-200 px-3.5 py-2.5 text-sm outline-none focus:border-brand-500 focus:ring-2 focus:ring-brand-100"
                />
              </div>
              <label className="inline-flex cursor-pointer items-center gap-2 text-sm font-medium text-slate-700">
                <input type="checkbox" checked={ePin} onChange={() => setEPin((v) => !v)} className="h-4 w-4 rounded border-slate-300 text-brand-600" />
                Pin to the top
              </label>
              {/* The audience is fixed once posted: it decides who was notified,
                  and those bells have already rung. Re-aiming it would leave one
                  group holding a notice they can no longer see and another never
                  told about one they now can. */}
              <p className="text-xs text-slate-400">Posted to {audienceOf(editing)}. Who it went to can&apos;t be changed — post a new announcement instead.</p>
            </div>
            <div className="flex justify-end gap-2 border-t border-slate-100 px-5 py-3">
              <button onClick={() => setEditing(null)} className="inline-flex h-10 items-center rounded-xl border border-slate-200 px-4 text-sm font-semibold text-slate-700 hover:bg-slate-50">Cancel</button>
              <button
                onClick={() => edit.mutate()}
                disabled={!eTitle.trim() || edit.isPending}
                className="inline-flex h-10 items-center gap-2 rounded-xl bg-gradient-to-r from-accent-400 to-accent-500 px-4 text-sm font-semibold text-white hover:brightness-95 disabled:opacity-50"
              >
                Save changes
              </button>
            </div>
          </div>
        </div>
      )}

      {bulkOpen && (
        <BulkDeleteDialog
          count={selection.count(ownFiltered.length)}
          noun={selection.count(ownFiltered.length) === 1 ? "announcement" : "announcements"}
          consequence="Only announcements you posted are included. Each disappears from every portal it was posted to; notifications already sent are not recalled. This cannot be undone."
          allMatching={selection.allMatching}
          busy={bulkBusy}
          onCancel={() => setBulkOpen(false)}
          onConfirm={() => void runBulkDelete()}
        />
      )}
      <Toast message={toast} />
    </>
  );
}
