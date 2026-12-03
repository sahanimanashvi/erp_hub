"use client";

import { useEffect, useMemo, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api, apiFetch, fetchAllPages, type Announcement, type Page } from "@skolar/api";
import { BulkActionBar, BulkDeleteButton, BulkDeleteDialog, NoticeBody, Pager, SelectCheckbox, useBulkSelection } from "@skolar/ui";
import { EyeOff, Loader2, Megaphone, Pencil, Pin, PinOff, Save, Search, Send, Trash2, Users, X } from "lucide-react";
import { bulkMessage, deleteEach } from "@super-admin/lib/bulk";
import { useAuth } from "@super-admin/lib/auth";
import { Card, PageHeader } from "@super-admin/components/ui";
import { ChooseSchoolFirst, Toast, useToast } from "@super-admin/components/actions";

/**
 * Platform communication — the announcements that have actually been posted.
 *
 * The page used to show invented campaigns with open rates and delivery
 * percentages, none of which the platform measures. It now reads and writes the
 * real announcement feed: what is posted here reaches the portals whose audience
 * it targets, and appears on their notification bells.
 *
 * Delivery and open rates are not shown, because nothing records them — an
 * announcement is pull-based, so there is no "delivered" event to count.
 *
 * Pinning and the display window were previously rendered but not settable —
 * the fields came back from the API and there was no way to change them. Both
 * are now editable, along with the text and audience, via PATCH.
 */
const inp =
  "w-full rounded-xl border border-slate-200 px-3.5 py-2.5 text-sm text-ink-800 outline-none focus:border-brand-500 focus:ring-2 focus:ring-brand-100";

const AUDIENCE: Record<string, { audience_type: string; audience_value?: string }> = {
  Everyone: { audience_type: "school" },
  Students: { audience_type: "role", audience_value: "student" },
  Parents: { audience_type: "role", audience_value: "parent" },
  Staff: { audience_type: "role", audience_value: "staff" },
};

// The school's own notices come to this list too (see the API), and the Notice
// Board addresses one notice to several roles, stored "student,parent", and to
// roles this form does not offer.
const ROLE_LABEL: Record<string, string> = {
  student: "Students", parent: "Parents", staff: "Staff", teacher: "Teachers",
  principal: "Principal", accountant: "Accountants", hr: "HR", librarian: "Librarians",
};
const labelOf = (a: Announcement) =>
  a.audience_type === "school" ? "Everyone"
    : (a.audience_value ?? "").split(",").map((r) => r.trim()).filter(Boolean)
      .map((r) => ROLE_LABEL[r] ?? r).join(", ") || "—";

/** The local calendar day, YYYY-MM-DD, to compare with a notice's dates. */
function todayIso(): string {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

/** Why readers do not see this notice today, or "" when they do. The super
 *  admin's list has every notice of the school, including the ones outside
 *  their display window, which no portal is showing. */
function hiddenReason(a: Announcement, today: string): string {
  if (a.starts_on && a.starts_on > today) return `Not showing yet: starts ${a.starts_on}`;
  if (a.ends_on && a.ends_on < today) return `Not showing: ended ${a.ends_on}`;
  return "";
}

const when = (iso: string) => {
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? iso : d.toLocaleString(undefined, { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });
};

/** Inline editor for one posted announcement — text, audience and display window. */
function EditRow({
  item, saving, onCancel, onSave,
}: {
  item: Announcement;
  saving: boolean;
  onCancel: () => void;
  onSave: (body: Parameters<typeof api.updateAnnouncement>[1]) => void;
}) {
  const [title, setTitle] = useState(item.title);
  const [body, setBody] = useState(item.body ?? "");
  const [audience, setAudience] = useState(labelOf(item));
  const [startsOn, setStartsOn] = useState(item.starts_on ?? "");
  const [endsOn, setEndsOn] = useState(item.ends_on ?? "");

  return (
    <div className="space-y-3 bg-brand-50/40 px-5 py-4">
      <input value={title} onChange={(e) => setTitle(e.target.value)} className={inp} placeholder="Title" />
      <textarea value={body} onChange={(e) => setBody(e.target.value)} rows={3} className={inp} placeholder="Message" />
      <div className="grid gap-3 sm:grid-cols-3">
        <select value={audience} onChange={(e) => setAudience(e.target.value)} className={inp}>
          {/* An audience this form cannot set (several roles, Teachers) is
              offered as itself, and kept unless another is chosen. */}
          {!AUDIENCE[labelOf(item)] && <option value={labelOf(item)}>{labelOf(item)}</option>}
          {Object.keys(AUDIENCE).map((a) => <option key={a} value={a}>{a}</option>)}
        </select>
        <input type="date" value={startsOn} onChange={(e) => setStartsOn(e.target.value)} className={inp} title="Show from" />
        <input type="date" value={endsOn} onChange={(e) => setEndsOn(e.target.value)} className={inp} title="Until" />
      </div>
      <div className="flex items-center gap-2">
        <button
          onClick={() => onSave({
            title: title.trim(),
            body: body.trim() || title.trim(),
            ...(AUDIENCE[audience] ?? {}),
            // Cleared dates are sent as null so the bound can actually be removed.
            starts_on: startsOn || null,
            ends_on: endsOn || null,
          })}
          disabled={saving || title.trim().length < 2}
          className="inline-flex h-10 items-center gap-2 rounded-xl bg-gradient-to-r from-accent-400 to-accent-500 px-4 text-sm font-semibold text-white transition hover:brightness-95 disabled:opacity-50"
        >
          {saving ? <Loader2 className="h-4 w-4 animate-spin" /> : <Save className="h-4 w-4" />} Save
        </button>
        <button onClick={onCancel} className="inline-flex h-10 items-center gap-2 rounded-xl border border-slate-200 bg-white px-4 text-sm font-semibold text-slate-700 transition hover:bg-slate-50">
          <X className="h-4 w-4" /> Cancel
        </button>
      </div>
    </div>
  );
}

function CommunicationPageScoped() {
  const qc = useQueryClient();
  const [toast, notify] = useToast();
  const [title, setTitle] = useState("");
  const [body, setBody] = useState("");
  const [audience, setAudience] = useState("Everyone");
  const [pinned, setPinned] = useState(false);
  const [startsOn, setStartsOn] = useState("");
  const [endsOn, setEndsOn] = useState("");
  const [q, setQ] = useState("");
  // The announcement currently open in the inline editor.
  const [editing, setEditing] = useState<Announcement | null>(null);

  // Every announcement, not the first 100 — the API pages at 100.
  const listQ = useQuery({
    queryKey: ["announcements", "all"],
    queryFn: () => fetchAllPages((limit, offset) => apiFetch<Page<Announcement>>(`/api/comm/announcements?limit=${limit}&offset=${offset}`)),
  });
  const items: Announcement[] = useMemo(() => listQ.data?.items ?? [], [listQ.data]);

  const rows = useMemo(() => {
    const needle = q.trim().toLowerCase();
    return items.filter((a) => !needle || [a.title, a.body ?? ""].some((x) => x.toLowerCase().includes(needle)));
  }, [items, q]);

  // Paged on screen; the selection, and "all matching", reach every page.
  const PER = 20;
  const [offset, setOffset] = useState(0);
  useEffect(() => setOffset(0), [q]);
  const visible = rows.slice(offset, offset + PER);
  const today = todayIso();
  const selection = useBulkSelection(visible.map((a) => a.id), q);
  const [bulkOpen, setBulkOpen] = useState(false);
  const [bulkBusy, setBulkBusy] = useState(false);
  async function runBulkDelete() {
    const ids = selection.allMatching ? rows.map((a) => a.id) : selection.ids;
    setBulkBusy(true);
    const r = await deleteEach(ids, (id) => api.deleteAnnouncement(id));
    setBulkBusy(false); setBulkOpen(false); selection.clear();
    qc.invalidateQueries({ queryKey: ["announcements"] });
    notify(bulkMessage(r.done === 1 ? "announcement" : "announcements", r));
  }

  const post = useMutation({
    mutationFn: () =>
      api.postAnnouncement({
        title: title.trim(),
        body: body.trim() || title.trim(),
        ...AUDIENCE[audience]!,
        is_pinned: pinned,
        ...(startsOn ? { starts_on: startsOn } : {}),
        ...(endsOn ? { ends_on: endsOn } : {}),
      }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["announcements"] });
      setTitle(""); setBody(""); setPinned(false); setStartsOn(""); setEndsOn("");
      notify("Posted — it is on the target portals now ✓");
    },
    onError: (e) => notify(e instanceof Error ? e.message : "Couldn't post that announcement"),
  });

  // Partial edit — used by the pin toggle and by the inline editor alike.
  const patch = useMutation({
    mutationFn: ({ id, body: b }: { id: string; body: Parameters<typeof api.updateAnnouncement>[1] }) =>
      api.updateAnnouncement(id, b),
    onSuccess: (_d, v) => {
      qc.invalidateQueries({ queryKey: ["announcements"] });
      setEditing(null);
      notify(v.body.is_pinned === undefined ? "Saved ✓" : v.body.is_pinned ? "Pinned to the top ✓" : "Unpinned ✓");
    },
    onError: (e) => notify(e instanceof Error ? e.message : "Couldn't save that change"),
  });

  const del = useMutation({
    mutationFn: (id: string) => api.deleteAnnouncement(id),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["announcements"] });
      notify("Deleted");
    },
    onError: () => notify("Couldn't delete that announcement"),
  });

  const byAudience = useMemo(() => {
    const m = new Map<string, number>();
    for (const a of items) m.set(labelOf(a), (m.get(labelOf(a)) ?? 0) + 1);
    return [...m.entries()].sort((a, b) => b[1] - a[1]);
  }, [items]);

  return (
    <>
      <PageHeader title="Communication" subtitle="Every announcement in this school, whoever posted it, and who it targets." />

      <div className="grid gap-3 sm:grid-cols-3">
        {[
          { label: "Announcements", value: items.length, icon: <Megaphone className="h-5 w-5" />, tile: "bg-brand-50 text-brand-600" },
          { label: "Audiences used", value: byAudience.length, icon: <Users className="h-5 w-5" />, tile: "bg-emerald-50 text-emerald-600" },
          { label: "Pinned", value: items.filter((a) => a.is_pinned).length, icon: <Megaphone className="h-5 w-5" />, tile: "bg-amber-50 text-amber-600" },
        ].map((k) => (
          <Card key={k.label} className="flex items-center gap-3">
            <span className={`grid h-11 w-11 shrink-0 place-items-center rounded-2xl ${k.tile}`}>{k.icon}</span>
            <div>
              <p className="text-2xl font-bold text-ink-900">{listQ.isLoading ? "—" : k.value}</p>
              <p className="text-sm text-slate-500">{k.label}</p>
            </div>
          </Card>
        ))}
      </div>

      <div className="mt-6 grid gap-6 lg:grid-cols-[380px_1fr]">
        <Card>
          <h2 className="mb-4 font-bold text-ink-900">Post an announcement</h2>
          <div className="space-y-3">
            <div>
              <label className="mb-1.5 block text-xs font-semibold text-slate-500">Title</label>
              <input value={title} onChange={(e) => setTitle(e.target.value)} placeholder="What is it about?" className={inp} />
            </div>
            <div>
              <label className="mb-1.5 block text-xs font-semibold text-slate-500">Message (optional)</label>
              <textarea value={body} onChange={(e) => setBody(e.target.value)} rows={4} placeholder="Anything more the reader needs" className={inp} />
            </div>
            <div>
              <label className="mb-1.5 block text-xs font-semibold text-slate-500">Send to</label>
              <select value={audience} onChange={(e) => setAudience(e.target.value)} className={inp}>
                {Object.keys(AUDIENCE).map((a) => <option key={a} value={a}>{a}</option>)}
              </select>
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="mb-1.5 block text-xs font-semibold text-slate-500">Show from</label>
                <input type="date" value={startsOn} onChange={(e) => setStartsOn(e.target.value)} className={inp} />
              </div>
              <div>
                <label className="mb-1.5 block text-xs font-semibold text-slate-500">Until</label>
                <input type="date" value={endsOn} onChange={(e) => setEndsOn(e.target.value)} className={inp} />
              </div>
            </div>
            <label className="flex items-center gap-2 text-sm text-ink-800">
              <input type="checkbox" checked={pinned} onChange={(e) => setPinned(e.target.checked)}
                className="h-4 w-4 rounded border-slate-300 text-brand-600 focus:ring-brand-200" />
              Pin to the top of the feed
            </label>
            <button
              onClick={() => post.mutate()}
              disabled={!title.trim() || post.isPending}
              className="inline-flex h-11 w-full items-center justify-center gap-2 rounded-xl bg-gradient-to-r from-accent-400 to-accent-500 px-5 text-sm font-semibold text-white transition hover:brightness-95 disabled:opacity-50"
            >
              {post.isPending ? <Loader2 className="h-4 w-4 animate-spin" /> : <Send className="h-4 w-4" />} Post
            </button>
            <p className="text-xs text-slate-400">
              Posting rings the notification bell of everyone in the audience.
            </p>
          </div>
        </Card>

        <Card className="p-0">
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-100 px-5 py-3.5">
            <div className="flex items-center gap-3">
              {visible.length > 0 && (
                <SelectCheckbox checked={selection.pageState === "all"} indeterminate={selection.pageState === "some"} onChange={selection.togglePage} label="Select every announcement on this page" />
              )}
              <h2 className="font-bold text-ink-900">Posted <span className="ml-1 text-sm font-normal text-slate-400">{rows.length}</span></h2>
            </div>
            <div className="relative">
              <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
              <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search announcements…" className={`${inp} w-56 pl-9`} />
            </div>
            <div className="w-full empty:hidden">
              <BulkActionBar selection={selection} total={rows.length} noun="announcements">
                <BulkDeleteButton onClick={() => setBulkOpen(true)} />
              </BulkActionBar>
            </div>
          </div>

          {listQ.isLoading ? (
            <p className="flex items-center justify-center gap-2 py-12 text-slate-400"><Loader2 className="h-5 w-5 animate-spin" /> Loading…</p>
          ) : rows.length === 0 ? (
            <p className="py-12 text-center text-sm text-slate-500">
              {q ? "Nothing matches that search." : "Nothing has been announced yet."}
            </p>
          ) : (
            <div className="divide-y divide-slate-50">
              {visible.map((a) => (
                editing?.id === a.id ? (
                  <EditRow
                    key={a.id}
                    item={a}
                    saving={patch.isPending}
                    onCancel={() => setEditing(null)}
                    onSave={(b) => patch.mutate({ id: a.id, body: b })}
                  />
                ) : (
                <div key={a.id} className="flex flex-wrap items-start gap-3 px-5 py-3.5">
                  <span className="pt-1"><SelectCheckbox checked={selection.isSelected(a.id)} onChange={() => selection.toggle(a.id)} label={`Select ${a.title}`} /></span>
                  <div className="min-w-0 flex-1">
                    <p className="truncate font-semibold text-ink-900">
                      {a.is_pinned && <Pin className="mr-1.5 inline h-3.5 w-3.5 text-amber-500" />}
                      {a.title}
                    </p>
                    {a.body && a.body !== a.title && <NoticeBody body={a.body} inline className="mt-0.5 line-clamp-2 block text-sm text-slate-600" />}
                    <p className="mt-1 text-xs text-slate-500">
                      {labelOf(a)} · {when(a.created_at)}
                      {a.starts_on && ` · from ${a.starts_on}`}
                      {a.ends_on && ` to ${a.ends_on}`}
                    </p>
                    {hiddenReason(a, today) && (
                      <p className="mt-1 inline-flex items-center gap-1 rounded-md bg-slate-100 px-2 py-0.5 text-xs font-medium text-slate-600">
                        <EyeOff className="h-3.5 w-3.5" /> {hiddenReason(a, today)}
                      </p>
                    )}
                  </div>
                  <div className="flex shrink-0 items-center gap-1">
                    <button
                      onClick={() => patch.mutate({ id: a.id, body: { is_pinned: !a.is_pinned } })}
                      disabled={patch.isPending}
                      title={a.is_pinned ? "Unpin" : "Pin to the top"}
                      className={`grid h-9 w-9 place-items-center rounded-lg transition disabled:opacity-50 ${a.is_pinned ? "text-amber-500 hover:bg-amber-50" : "text-slate-400 hover:bg-amber-50 hover:text-amber-600"}`}
                    >
                      {a.is_pinned ? <PinOff className="h-4 w-4" /> : <Pin className="h-4 w-4" />}
                    </button>
                    <button
                      onClick={() => setEditing(a)}
                      title="Edit"
                      className="grid h-9 w-9 place-items-center rounded-lg text-slate-400 transition hover:bg-brand-50 hover:text-brand-600"
                    >
                      <Pencil className="h-4 w-4" />
                    </button>
                    <button
                      onClick={() => del.mutate(a.id)}
                      title="Delete"
                      className="grid h-9 w-9 place-items-center rounded-lg text-slate-400 transition hover:bg-rose-50 hover:text-rose-600"
                    >
                      <Trash2 className="h-4 w-4" />
                    </button>
                  </div>
                </div>
                )
              ))}
              <Pager offset={offset} limit={PER} total={rows.length} onOffset={setOffset} />
            </div>
          )}
        </Card>
      </div>

      {bulkOpen && (
        <BulkDeleteDialog
          count={selection.count(rows.length)}
          noun={selection.count(rows.length) === 1 ? "announcement" : "announcements"}
          consequence="Each disappears from every portal it was posted to. Notifications already sent are not recalled. This cannot be undone."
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


/**
 * Communication is a SCHOOL-scoped screen, so it refuses to run without a school.
 *
 * The backend decides which tenant a write lands in from the `sch` claim on the
 * session token — never from anything in the request — so with no school
 * selected a new record has nowhere to go. Reads are worse: they pool every
 * tenant's rows into one table with no column saying which school each belongs
 * to, and the page offered an Add button over the top of that. The bulk-import
 * screen already refused on exactly this ground; this is the same guard.
 *
 * The guard wraps rather than short-circuits inside CommunicationPageScoped, so the inner
 * component's hooks are never partially run.
 */
export default function CommunicationPage() {
  const { activeSchool } = useAuth();
  if (!activeSchool) {
    return (
      <>
        <PageHeader title="Communication" subtitle="Pick a school to work inside." />
        <ChooseSchoolFirst what="Announcements and messages" />
      </>
    );
  }
  return <CommunicationPageScoped />;
}
