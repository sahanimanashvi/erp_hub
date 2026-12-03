"use client";

import { useMemo, useState } from "react";
import {
  List,
  Image as ImageIcon,
  Printer,
  Minus,
  Download,
  Pencil,
  Trash2,
} from "lucide-react";
import { ConfirmModal, Toast, useToast } from "@principal/components/actions";
import { nameProblem } from "@principal/lib/transport-rules";
import { fmtCreated, useModuleRecords } from "@principal/lib/records";
import { PageTitle } from "@principal/components/shell/PageTitle";

const inp =
  "w-full rounded-xl border border-slate-200 px-3.5 py-2.5 text-sm text-ink-800 outline-none placeholder:text-slate-400 focus:border-brand-500 focus:ring-2 focus:ring-brand-100";


/** The body and the addresses are the template. Submit used to save the name,
 *  the subject and a timestamp, so a template saved with merge variables came
 *  back empty — nothing to send and nothing to download. */
type EmailRowData = {
  name: string;
  subject: string;
  fromEmail: string;
  ccEmail: string;
  bccEmail: string;
  body: string;
  createDate: string;
  enabled: boolean;
};

/** The same limits the API holds (app/record_rules.py, cfg-email-template): BUG-354. */
const SUBJECT_MAX = 200, BODY_MAX = 20000;
const EMAIL = /^[^\s@,;]+@[^\s@,;]+\.[^\s@,;]{2,}$/;
const emailList = (raw: string) => raw.split(/[,;]/).map((x) => x.trim()).filter(Boolean);
function templateProblem(t: { name: string; subject: string; fromEmail: string; ccEmail: string; bccEmail: string; body: string }, others: { name: string }[]): string | null {
  const why = nameProblem(t.name, "Template name", 80);
  if (why) return why;
  if (others.some((o) => o.name.trim().toLowerCase() === t.name.trim().toLowerCase())) return `There is already a template called “${t.name.trim()}”.`;
  if (!t.subject.trim()) return "Subject is required.";
  if (t.subject.length > SUBJECT_MAX) return `The subject can be at most ${SUBJECT_MAX} characters.`;
  if (/[\r\n]/.test(t.subject)) return "The subject is one line.";
  if (t.fromEmail.trim() && !EMAIL.test(t.fromEmail.trim())) return "The From email is not an email address.";
  for (const [label, raw] of [["Cc", t.ccEmail], ["Bcc", t.bccEmail]] as const) {
    const bad = emailList(raw).find((x) => !EMAIL.test(x));
    if (bad) return `${label}: “${bad}” is not an email address. Separate several with commas.`;
  }
  if (!t.body.trim()) return "Email body is required.";
  if (t.body.length > BODY_MAX) return `The body can be at most ${BODY_MAX.toLocaleString("en-IN")} characters.`;
  return null;
}

function stamp() {
  const d = new Date();
  const mon = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"][d.getMonth()] ?? "";
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${pad(d.getDate())} ${mon}, ${d.getFullYear()} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

function Lbl({ children, req }: { children: React.ReactNode; req?: boolean }) {
  return <label className="mb-1.5 block text-sm font-semibold text-slate-700">{children}{req && <span className="text-rose-500"> *</span>}</label>;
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

export default function EmailTemplatePage() {
  const [toast, notify] = useToast();
  // Persisted per school — Submit used to push into local state only.
  const store = useModuleRecords<EmailRowData>("cfg-email-template");
  const rows = useMemo(
    () => store.rows.map((r) => ({ id: r.id, created: fmtCreated(r.created_at), ...r.data })),
    [store.rows],
  );

  const [name, setName] = useState("");
  const [subject, setSubject] = useState("");
  const [fromEmail, setFromEmail] = useState("");
  const [ccEmail, setCcEmail] = useState("");
  const [bccEmail, setBccEmail] = useState("");
  const [enabled, setEnabled] = useState(true);
  const [body, setBody] = useState("");
  const [confirmDel, setConfirmDel] = useState<{ id: string; name: string } | null>(null);
  // A saved template could only be deleted: a typo in its body, or switching it
  // off, meant deleting and writing it again (sheet round 9, BUG-43).
  const [editing, setEditing] = useState<string | null>(null);

  const [pageSize, setPageSize] = useState(10);
  const [page, setPage] = useState(1);
  const [query, setQuery] = useState("");

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return rows.filter((r) => !q || [r.name, r.subject, r.createDate].some((x) => x.toLowerCase().includes(q)));
  }, [rows, query]);
  const pageCount = Math.max(1, Math.ceil(filtered.length / pageSize));
  const safePage = Math.min(page, pageCount);
  const start = (safePage - 1) * pageSize;
  const pageRows = filtered.slice(start, start + pageSize);


  function reset() {
    setEditing(null); setName(""); setSubject(""); setFromEmail(""); setCcEmail(""); setBccEmail(""); setEnabled(true); setBody("");
  }

  async function submit() {
    const why = templateProblem({ name, subject, fromEmail, ccEmail, bccEmail, body }, rows.filter((r) => r.id !== editing));
    if (why) return notify(why);
    const data = {
      name: name.trim().replace(/\s+/g, " "), subject: subject.trim(),
      fromEmail: fromEmail.trim(), ccEmail: emailList(ccEmail).join(", "), bccEmail: emailList(bccEmail).join(", "),
      body, enabled,
    };
    try {
      if (editing) {
        const was = rows.find((r) => r.id === editing);
        await store.update({ id: editing, data: { ...data, createDate: was?.createDate ?? stamp() } });
        notify("Email template updated ✓");
      } else {
        await store.create({ ...data, createDate: stamp() });
        notify("Email template saved ✓");
      }
      reset();
    } catch (e) {
      notify(e instanceof Error ? e.message : "Couldn't save");
    }
  }

  function edit(r: EmailRowData & { id: string }) {
    setEditing(r.id);
    setName(r.name ?? ""); setSubject(r.subject ?? ""); setFromEmail(r.fromEmail ?? ""); setCcEmail(r.ccEmail ?? "");
    setBccEmail(r.bccEmail ?? ""); setEnabled(r.enabled !== false); setBody(r.body ?? "");
    if (typeof window !== "undefined") window.scrollTo({ top: 0, behavior: "smooth" });
  }

  /** Download one template as an .html file — subject, addresses and body,
   *  merge variables left exactly as written. The Download control on this
   *  screen used to be decoration: it had no handler at all. */
  function download(r: EmailRowData) {
    const esc = (v: string) => v.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
    const html = [
      "<!doctype html>",
      '<html lang="en"><head><meta charset="utf-8">',
      `<title>${esc(r.name)}</title></head><body>`,
      `<h1>${esc(r.name)}</h1>`,
      `<p><strong>Subject:</strong> ${esc(r.subject)}</p>`,
      r.fromEmail ? `<p><strong>From:</strong> ${esc(r.fromEmail)}</p>` : "",
      r.ccEmail ? `<p><strong>Cc:</strong> ${esc(r.ccEmail)}</p>` : "",
      r.bccEmail ? `<p><strong>Bcc:</strong> ${esc(r.bccEmail)}</p>` : "",
      "<hr>",
      // The body is text, written into the file as text: markup in it is shown,
      // never run (BUG-354).
      `<div style="white-space:pre-wrap">${esc(r.body)}</div>`,
      "</body></html>",
    ].filter(Boolean).join("\n");
    const blob = new Blob([html], { type: "text/html;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `${r.name.replace(/[^a-z0-9]+/gi, "-").replace(/^-+|-+$/g, "") || "email-template"}.html`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
    notify("Template downloaded ✓");
  }

  async function removeTemplate(id: string) {
    try {
      await store.remove(id);
      if (editing === id) reset();
      notify("Email template deleted ✓");
    } catch (e) {
      notify(e instanceof Error ? e.message : "Couldn't delete");
    }
  }

  return (
    <div className="w-full space-y-6">
      <PageTitle>{"Email Templates"}</PageTitle>

      {/* Basic Details */}
      <section className="rounded-2xl border border-slate-100 bg-white p-5 shadow-sm sm:p-6">
        <h2 className="mb-4 border-b border-slate-100 pb-3 text-base font-bold text-ink-900">Basic Details</h2>
        <div className="grid gap-4 sm:grid-cols-2">
          <div><Lbl req>Name</Lbl><input value={name} onChange={(e) => setName(e.target.value)} maxLength={80} placeholder="Enter Name" className={inp} /></div>
          <div><Lbl req>Subject</Lbl><input value={subject} onChange={(e) => setSubject(e.target.value)} maxLength={SUBJECT_MAX} placeholder="Enter Subject" className={inp} /></div>
          <div><Lbl>From Email</Lbl><input type="email" value={fromEmail} onChange={(e) => setFromEmail(e.target.value.trim())} maxLength={120} placeholder="office@yourschool.edu.in" className={inp} /></div>
          <div><Lbl>Cc Email</Lbl><input value={ccEmail} onChange={(e) => setCcEmail(e.target.value)} maxLength={500} placeholder="One or more, separated by commas" className={inp} /></div>
          <div><Lbl>Bcc Email</Lbl><input value={bccEmail} onChange={(e) => setBccEmail(e.target.value)} maxLength={500} placeholder="One or more, separated by commas" className={inp} /></div>
          <div className="flex items-end pb-2.5"><Check label="Enabled" checked={enabled} onChange={() => setEnabled((v) => !v)} /></div>
        </div>
      </section>

      {/* Email Body */}
      <section className="rounded-2xl border border-slate-100 bg-white p-5 shadow-sm sm:p-6">
        <div className="mb-4 border-b border-slate-100 pb-3">
          <h2 className="text-base font-bold text-ink-900">Email Body <span className="text-rose-500">*</span></h2>
          <p className="mt-0.5 text-xs font-medium text-slate-400">email template compose</p>
        </div>
        <textarea
          value={body}
          onChange={(e) => setBody(e.target.value)}
          maxLength={BODY_MAX}
          placeholder="Type something"
          className="min-h-[360px] w-full rounded-xl border border-slate-200 px-3.5 py-3 text-sm text-ink-800 outline-none placeholder:text-slate-400 focus:border-brand-500 focus:ring-2 focus:ring-brand-100"
        />
      </section>


      {/* Submit bar */}
      <section className="rounded-2xl border border-slate-100 bg-white p-5 shadow-sm sm:p-6">
        <div className="flex justify-end gap-2">
          {editing && <button onClick={reset} className="inline-flex h-11 items-center rounded-xl border border-slate-200 px-5 text-sm font-semibold text-slate-700 transition hover:bg-slate-50">Cancel</button>}
          <button onClick={submit} disabled={store.saving} className="inline-flex h-11 items-center rounded-xl bg-emerald-600 px-8 text-sm font-semibold text-white transition hover:bg-emerald-700 disabled:opacity-60">{editing ? "Update" : "Submit"}</button>
        </div>
      </section>

      {/* List */}
      <section className="rounded-2xl border border-slate-100 bg-white p-5 shadow-sm sm:p-6">
        <h2 className="mb-4 border-b border-slate-100 pb-3 text-base font-bold text-ink-900">All Email Template List</h2>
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
                <th className="px-4 py-3">Name</th><th className="px-4 py-3">Subject</th><th className="px-4 py-3">Create Date</th><th className="px-4 py-3">Enabled</th><th className="px-4 py-3 text-right">Actions</th>
              </tr>
            </thead>
            <tbody>
              {pageRows.length === 0 ? (
                <tr><td colSpan={5} className="px-4 py-10 text-center text-slate-400">{store.isLoading ? "Loading…" : store.isError ? "Couldn\'t load." : "No data available in table"}</td></tr>
              ) : pageRows.map((r) => (
                <tr key={r.id} className="border-b border-slate-50 last:border-0 hover:bg-slate-50/60">
                  <td className="px-4 py-3 font-medium text-ink-800">{r.name}</td>
                  <td className="px-4 py-3 text-ink-700">{r.subject}</td>
                  <td className="px-4 py-3 text-ink-700">{r.createDate}</td>
                  <td className="px-4 py-3"><span className={`inline-flex rounded-full px-2.5 py-0.5 text-xs font-semibold ${r.enabled ? "bg-emerald-50 text-emerald-700" : "bg-slate-100 text-slate-500"}`}>{r.enabled ? "Yes" : "No"}</span></td>
                  <td className="px-4 py-3">
                    <div className="flex items-center justify-end gap-1">
                      <button onClick={() => edit(r)} title="Edit" aria-label="Edit" className="inline-grid h-8 w-8 place-items-center rounded-lg text-slate-400 transition hover:bg-brand-50 hover:text-brand-600"><Pencil className="h-4 w-4" /></button>
                      <button onClick={() => download(r)} title="Download" aria-label="Download" className="inline-grid h-8 w-8 place-items-center rounded-lg text-slate-500 transition hover:bg-brand-50 hover:text-brand-600"><Download className="h-4 w-4" /></button>
                      <button onClick={() => setConfirmDel({ id: r.id, name: r.name })} title="Delete" aria-label="Delete" className="inline-grid h-8 w-8 place-items-center rounded-lg text-rose-500 transition hover:bg-rose-50 hover:text-rose-600"><Trash2 className="h-4 w-4" /></button>
                    </div>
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

      {confirmDel && (
        <ConfirmModal
          title="Delete this template?"
          message={<>“{confirmDel.name}” will be removed.</>}
          confirmLabel="Delete"
          tone="danger"
          onClose={() => setConfirmDel(null)}
          onConfirm={() => { const id = confirmDel.id; setConfirmDel(null); void removeTemplate(id); }}
        />
      )}
      <Toast message={toast} />
    </div>
  );
}
