"use client";

import { useMemo, useState } from "react";
import {
  List,
  Image as ImageIcon,
  Printer,
  Minus,
  Trash2,
} from "lucide-react";
import { ConfirmModal, Toast, useToast } from "@principal/components/actions";
import { fmtCreated, useModuleRecords } from "@principal/lib/records";
import { PageTitle } from "@principal/components/shell/PageTitle";

const inp =
  "w-full rounded-xl border border-slate-200 px-3.5 py-2.5 text-sm text-ink-800 outline-none placeholder:text-slate-400 focus:border-brand-500 focus:ring-2 focus:ring-brand-100";

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];


/** The newsletter, not a stub of it: Submit used to save the title and a
 *  timestamp and drop the publish date and the whole body on the floor. */
type NewsletterData = { title: string; publishDate: string; body: string; createDate: string; enabled: boolean };
function fmtNow(): string {
  const d = new Date();
  const day = String(d.getDate()).padStart(2, "0");
  const hh = String(d.getHours()).padStart(2, "0");
  const mm = String(d.getMinutes()).padStart(2, "0");
  return `${day} ${MONTHS[d.getMonth()] ?? ""}, ${d.getFullYear()} ${hh}:${mm}`;
}

function Lbl({ children, req }: { children: React.ReactNode; req?: boolean }) {
  return <label className="mb-1.5 block text-sm font-semibold text-slate-700">{children}{req && <span className="text-rose-500">*</span>}</label>;
}
function Check({ label, checked, onChange }: { label: string; checked: boolean; onChange: () => void }) {
  return (
    <label className="inline-flex cursor-pointer items-center gap-2 text-sm font-medium text-slate-700">
      <span className={`grid h-5 w-5 place-items-center rounded-md border transition ${checked ? "border-emerald-500 bg-emerald-500 text-white" : "border-slate-300 bg-white"}`}>
        {checked && <svg viewBox="0 0 20 20" className="h-3.5 w-3.5" fill="currentColor"><path d="M8 13.5l-3.5-3.5 1.4-1.4L8 10.7l6.1-6.1 1.4 1.4z" /></svg>}
      </span>
      <input type="checkbox" checked={checked} onChange={onChange} className="sr-only" />
      {label}
    </label>
  );
}

export default function NewsletterPage() {
  const [toast, notify] = useToast();
  // Persisted per school — Submit used to push into local state only.
  const store = useModuleRecords<NewsletterData>("comm-newsletter");
  const rows = useMemo(
    () => store.rows.map((r) => ({ id: r.id, created: fmtCreated(r.created_at), ...r.data })),
    [store.rows],
  );

  const [title, setTitle] = useState("");
  const [publishDate, setPublishDate] = useState("");
  const [body, setBody] = useState("");
  const [enabled, setEnabled] = useState(true);
  const [confirmId, setConfirmId] = useState<string | null>(null);

  const [pageSize, setPageSize] = useState(10);
  const [page, setPage] = useState(1);
  const [query, setQuery] = useState("");

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return rows.filter((r) => !q || [r.title, r.createDate].some((x) => x.toLowerCase().includes(q)));
  }, [rows, query]);
  const pageCount = Math.max(1, Math.ceil(filtered.length / pageSize));
  const safePage = Math.min(page, pageCount);
  const start = (safePage - 1) * pageSize;
  const pageRows = filtered.slice(start, start + pageSize);

  async function submit() {
    if (!title.trim()) return notify("Newsletter title is required");
    if (!body.trim()) return notify("Newsletter body is required");
    try {
      await store.create({ title: title.trim(), publishDate, body: body.trim(), createDate: fmtNow(), enabled });
      // An enabled newsletter rings every teacher's, parent's and student's bell,
      // and is on their portals' School Newsletter page (sheet round 11, BUG-162).
      notify(enabled ? "Newsletter published — teachers, parents and students are notified ✓" : "Newsletter saved, not enabled — nobody is notified and it is not shown");
  setTitle(""); setPublishDate(""); setBody(""); setEnabled(true);
    } catch (e) {
      notify(e instanceof Error ? e.message : "Couldn't save");
    }
  }
  async function remove(id: string) {
    setConfirmId(null);
    try {
      await store.remove(id);
    notify("Newsletter removed ✓");
    } catch (e) {
      notify(e instanceof Error ? e.message : "Couldn't remove");
    }
  }

  return (
    <div className="w-full space-y-6">
      <PageTitle>{"Newsletter"}</PageTitle>

      {/* Create */}
      <section className="rounded-2xl border border-slate-100 bg-white p-5 shadow-sm sm:p-6">
        <h2 className="mb-4 border-b border-slate-100 pb-3 text-base font-bold text-ink-900">Create Newsletter</h2>

        <div className="grid gap-4 sm:grid-cols-2">
          <div><Lbl req>Title</Lbl><input value={title} onChange={(e) => setTitle(e.target.value)} placeholder="Enter Newsletter Title" className={inp} /></div>
          <div><Lbl>Publish Date</Lbl><input type="date" value={publishDate} onChange={(e) => setPublishDate(e.target.value)} className={`${inp} ${publishDate ? "" : "text-slate-400"}`} /></div>
        </div>

        <div className="mt-5">
          <Lbl req>Newsletter Body</Lbl>
          <textarea
            value={body}
            onChange={(e) => setBody(e.target.value)}
            placeholder="Type something"
            className="min-h-[320px] w-full rounded-xl border border-slate-200 px-3.5 py-3 text-sm text-ink-800 outline-none placeholder:text-slate-400 focus:border-brand-500 focus:ring-2 focus:ring-brand-100"
          />
        </div>

        <div className="mt-5 flex flex-wrap items-center justify-between gap-4 border-t border-slate-100 pt-5">
          <Check label="Enabled" checked={enabled} onChange={() => setEnabled((v) => !v)} />
          <button onClick={submit} className="inline-flex h-11 items-center rounded-xl bg-emerald-600 px-8 text-sm font-semibold text-white transition hover:bg-emerald-700">Submit</button>
        </div>
      </section>

      {/* List */}
      <section className="rounded-2xl border border-slate-100 bg-white p-5 shadow-sm sm:p-6">
        <h2 className="mb-4 border-b border-slate-100 pb-3 text-base font-bold text-ink-900">All Newsletter List</h2>
        <div className="mb-3 flex flex-wrap items-center justify-between gap-3">
          <label className="flex items-center gap-2 text-sm text-slate-500">Show
            <select value={pageSize} onChange={(e) => { setPageSize(Number(e.target.value)); setPage(1); }} className="rounded-lg border border-slate-200 px-2 py-1.5 text-sm">{[10, 25, 50].map((n) => <option key={n} value={n}>{n}</option>)}</select> entries
          </label>
          <label className="flex items-center gap-2 text-sm text-slate-500">Search:<input value={query} onChange={(e) => { setQuery(e.target.value); setPage(1); }} className="rounded-lg border border-slate-200 px-3 py-1.5 text-sm" /></label>
        </div>
        <div className="overflow-x-auto rounded-xl border border-slate-100">
          <table className="w-full min-w-[720px] text-sm">
            <thead>
              <tr className="border-b border-slate-100 text-left text-xs font-semibold uppercase tracking-wide text-slate-400">
                <th className="px-4 py-3">Title</th><th className="px-4 py-3">Create Date</th><th className="px-4 py-3">Enabled</th><th className="px-4 py-3">Action</th>
              </tr>
            </thead>
            <tbody>
              {pageRows.length === 0 ? (
                <tr><td colSpan={4} className="px-4 py-10 text-center text-slate-400">{store.isLoading ? "Loading…" : store.isError ? "Couldn\'t load." : "No data available in table"}</td></tr>
              ) : pageRows.map((r) => (
                <tr key={r.id} className="border-b border-slate-50 last:border-0 hover:bg-slate-50/60">
                  <td className="px-4 py-3 font-medium text-ink-800">{r.title}</td>
                  <td className="px-4 py-3 text-ink-700">{r.createDate}</td>
                  <td className="px-4 py-3"><span className={`inline-flex rounded-full px-2.5 py-0.5 text-xs font-semibold ${r.enabled ? "bg-emerald-50 text-emerald-700" : "bg-slate-100 text-slate-500"}`}>{r.enabled ? "Yes" : "No"}</span></td>
                  <td className="px-4 py-3">
                    <button onClick={() => setConfirmId(r.id)} title="Delete" aria-label="Delete" className="grid h-8 w-8 place-items-center rounded-lg text-rose-500 transition hover:bg-rose-50">
                      <Trash2 className="h-4 w-4" />
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <div className="mt-3 flex flex-wrap items-center justify-between gap-3 text-sm text-slate-500">
          <span>Showing {filtered.length === 0 ? 0 : start + 1} to {Math.min(start + pageSize, filtered.length)} of {filtered.length} entries</span>
          <div className="flex items-center gap-1">
            <button onClick={() => setPage((p) => Math.max(1, p - 1))} disabled={safePage === 1} className="rounded-lg border border-slate-200 px-3 py-1.5 disabled:opacity-40">Previous</button>
            {Array.from({ length: pageCount }, (_, i) => i + 1).slice(Math.max(0, safePage - 3), safePage + 2).map((n) => (
              <button key={n} onClick={() => setPage(n)} className={n === safePage ? "rounded-lg bg-brand-600 px-3 py-1.5 font-semibold text-white" : "rounded-lg border border-slate-200 px-3 py-1.5 hover:bg-slate-50"}>{n}</button>
            ))}
            <button onClick={() => setPage((p) => Math.min(pageCount, p + 1))} disabled={safePage === pageCount} className="rounded-lg border border-slate-200 px-3 py-1.5 disabled:opacity-40">Next</button>
          </div>
        </div>
      </section>

      {confirmId && (
        <ConfirmModal
          title="Delete newsletter"
          message="This removes the newsletter permanently."
          confirmLabel="Delete"
          onClose={() => setConfirmId(null)}
          onConfirm={() => remove(confirmId)}
        />
      )}
      <Toast message={toast} />
    </div>
  );
}
