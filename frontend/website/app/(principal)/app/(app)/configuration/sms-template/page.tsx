"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { Pencil, Trash2 } from "lucide-react";
import { ConfirmModal, Toast, useToast } from "@principal/components/actions";
import { fmtCreated, useModuleRecords } from "@principal/lib/records";
import { PageTitle } from "@principal/components/shell/PageTitle";

const inp =
  "w-full rounded-xl border border-slate-200 px-3.5 py-2.5 text-sm text-ink-800 outline-none placeholder:text-slate-400 focus:border-brand-500 focus:ring-2 focus:ring-brand-100";

/** The whole template, not just its name: the body is what a send uses, and
 *  dropping it on save meant every saved template was an empty shell. */
type SmsRowData = {
  name: string;
  dlt: string;
  smsBody: string;
  sampleBody: string;
  createDate: string;
  enabled: boolean;
};

/** GSM-7 messages are billed in 160-character segments; 153 once a message is
 *  long enough to need a concatenation header. Getting this wrong is what makes
 *  a school's SMS bill three times what they expected. */
function segments(n: number): number {
  if (n === 0) return 0;
  return n <= 160 ? 1 : Math.ceil(n / 153);
}

/** A DLT Content Template ID is 19 digits (the API holds the same rule:
 *  erp-service record_rules.dlt_id_problem; sheet round 11, BUG-156). */
const DLT_DIGITS = 19;
function dltProblem(v: string): string {
  const t = v.trim();
  if (!t) return "DLT Template Id is required";
  if (!/^[0-9]+$/.test(t)) return "The DLT Template Id is numbers only: no letters, spaces or symbols";
  if (t.length !== DLT_DIGITS) return `The DLT Template Id is ${DLT_DIGITS} digits, as DLT issued it (${t.length} typed)`;
  return "";
}

/** The variables a template can carry, with the sample each is shown with.
 *  Inserted as {student_name}; DLT registers each one as {#var#}. */
const VARIABLES: { key: string; label: string; sample: string }[] = [
  { key: "student_name", label: "Student name", sample: "Asha Verma" },
  { key: "parent_name", label: "Parent name", sample: "Mr. Verma" },
  { key: "class_name", label: "Class", sample: "Class 6 - A" },
  { key: "roll_no", label: "Roll no.", sample: "12" },
  { key: "date", label: "Date", sample: "12 Nov 2026" },
  { key: "time", label: "Time", sample: "10:30 AM" },
  { key: "amount", label: "Amount", sample: "Rs 5000" },
  { key: "due_date", label: "Due date", sample: "20 Nov 2026" },
  { key: "exam_name", label: "Exam name", sample: "Half Yearly" },
  { key: "school_name", label: "School name", sample: "Green Valley School" },
];
const SAMPLE = Object.fromEntries(VARIABLES.map((v) => [v.key, v.sample]));
const VAR_RE = /\{#var#\}|\{([a-z][a-z0-9_]*)\}/gi;
/** The SMS as a parent reads it: each variable filled with a sample value. */
function samplePreview(body: string): string {
  return body.replace(VAR_RE, (m, k?: string) => (k ? SAMPLE[k.toLowerCase()] ?? m : "Sample"));
}
/** The body as DLT registers it: every variable as {#var#}. */
function dltText(body: string): string {
  return body.replace(VAR_RE, "{#var#}");
}
/** Variables in the body the list above does not have (a typo such as {studnet_name}). */
function unknownVariables(body: string): string[] {
  const out = new Set<string>();
  for (const m of body.matchAll(VAR_RE)) if (m[1] && !(m[1].toLowerCase() in SAMPLE)) out.add(m[0]);
  return Array.from(out);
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

export default function SmsTemplatePage() {
  const [toast, notify] = useToast();
  // Persisted per school — Submit used to push into local state only.
  const store = useModuleRecords<SmsRowData>("cfg-sms-template");
  const rows = useMemo(
    () => store.rows.map((r) => ({ id: r.id, created: fmtCreated(r.created_at), ...r.data })),
    [store.rows],
  );

  const [name, setName] = useState("");
  const [dlt, setDlt] = useState("");
  const [smsBody, setSmsBody] = useState("");
  const bodyBox = useRef<HTMLTextAreaElement>(null);
  // The sample is made from the body, not typed: it is the body with each
  // variable filled in, so it can never disagree with it (sheet round 11, BUG-156).
  const sampleBody = samplePreview(smsBody);
  const hasVariables = /\{#var#\}|\{[a-z][a-z0-9_]*\}/i.test(smsBody);

  // Where the cursor goes once an inserted variable is on screen.
  const caret = useRef<number | null>(null);
  useEffect(() => {
    const el = bodyBox.current;
    if (caret.current === null || !el) return;
    el.focus();
    el.setSelectionRange(caret.current, caret.current);
    caret.current = null;
  }, [smsBody]);

  /** Put a variable where the cursor is in Sms Body. */
  function insertVariable(key: string) {
    const token = `{${key}}`;
    const el = bodyBox.current;
    const at = el ? el.selectionStart ?? smsBody.length : smsBody.length;
    const end = el ? el.selectionEnd ?? at : at;
    caret.current = at + token.length;
    setSmsBody(smsBody.slice(0, at) + token + smsBody.slice(end));
  }
  const [enabled, setEnabled] = useState(true);
  const [editing, setEditing] = useState<string | null>(null);
  const [confirmId, setConfirmId] = useState<string | null>(null);

  const chars = smsBody.length;
  const parts = segments(chars);

  const [pageSize, setPageSize] = useState(10);
  const [page, setPage] = useState(1);
  const [query, setQuery] = useState("");

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return rows.filter((r) => !q || [r.name, r.createDate].some((x) => x.toLowerCase().includes(q)));
  }, [rows, query]);
  const pageCount = Math.max(1, Math.ceil(filtered.length / pageSize));
  const safePage = Math.min(page, pageCount);
  const start = (safePage - 1) * pageSize;
  const pageRows = filtered.slice(start, start + pageSize);

  function reset() {
    setEditing(null); setName(""); setDlt(""); setSmsBody(""); setEnabled(true);
  }

  async function submit() {
    if (!name.trim()) return notify("Name is required");
    const badDlt = dltProblem(dlt);
    if (badDlt) return notify(badDlt);
    if (!smsBody.trim()) return notify("Sms Body is required — a template with no text sends nothing");
    const unknown = unknownVariables(smsBody);
    if (unknown.length) return notify(`${unknown.join(", ")} is not a variable this template can use. Pick one from Insert variable.`);
    // Sends pick a template by name, so two of one name could not be told apart (sheet round 9, BUG-43).
    const key = name.trim().replace(/\s+/g, " ").toLowerCase();
    if (rows.some((r) => r.id !== editing && String(r.name ?? "").trim().replace(/\s+/g, " ").toLowerCase() === key)) {
      return notify(`There is already a template called “${name.trim()}”.`);
    }
    const data: SmsRowData = {
      name: name.trim(), dlt: dlt.trim(), smsBody: smsBody.trim(),
      sampleBody: sampleBody.trim(), createDate: stamp(), enabled,
    };
    try {
      if (editing) {
        // Keep the date it was first made (sheet round 9, BUG-43).
        await store.update({ id: editing, data: { ...data, createDate: rows.find((r) => r.id === editing)?.createDate ?? data.createDate } });
        notify("SMS template updated ✓");
      } else {
        await store.create(data);
        notify("SMS template saved ✓");
      }
      reset();
    } catch (e) {
      notify(e instanceof Error ? e.message : "Couldn't save");
    }
  }

  function edit(r: { id: string; name: string; dlt?: string; smsBody?: string; enabled: boolean }) {
    setEditing(r.id);
    setName(r.name); setDlt(r.dlt ?? ""); setSmsBody(r.smsBody ?? "");
    setEnabled(r.enabled);
    if (typeof window !== "undefined") window.scrollTo({ top: 0, behavior: "smooth" });
  }

  async function remove(id: string) {
    setConfirmId(null);
    try {
      await store.remove(id);
      if (editing === id) reset();
      notify("SMS template deleted ✓");
    } catch (e) {
      notify(e instanceof Error ? e.message : "Couldn't delete");
    }
  }

  return (
    <div className="w-full space-y-6">
      <PageTitle>{"SMS Templates"}</PageTitle>

      {/* Add */}
      <section className="rounded-2xl border border-slate-100 bg-white p-5 shadow-sm sm:p-6">
        <h2 className="mb-4 border-b border-slate-100 pb-3 text-base font-bold text-ink-900">Sms Template</h2>
        <div className="grid gap-4 sm:grid-cols-2">
          <div><Lbl req>Name</Lbl><input value={name} onChange={(e) => setName(e.target.value)} placeholder="Enter Name" className={inp} /></div>
          <div>
            <Lbl req>DLT Template Id</Lbl>
            {/* Digits only, as DLT issues it: letters and symbols never reach the box. */}
            <input
              value={dlt}
              onChange={(e) => setDlt(e.target.value.replace(/\D/g, "").slice(0, DLT_DIGITS))}
              inputMode="numeric"
              maxLength={DLT_DIGITS}
              placeholder={`Enter the ${DLT_DIGITS}-digit DLT Template Id`}
              aria-invalid={!!dlt && !!dltProblem(dlt)}
              data-testid="sms-dlt-id"
              className={inp}
            />
            <p className={`mt-1.5 text-xs font-medium ${dlt && dltProblem(dlt) ? "text-amber-600" : "text-slate-400"}`}>
              {dlt.length} of {DLT_DIGITS} digits
            </p>
          </div>
          <div>
            <Lbl req>Sms Body</Lbl>
            <div className="mb-2 flex flex-wrap items-center gap-1.5" data-testid="sms-variables">
              <span className="text-xs font-semibold text-slate-500">Insert variable:</span>
              {VARIABLES.map((v) => (
                <button key={v.key} type="button" onClick={() => insertVariable(v.key)} title={`Insert {${v.key}}`}
                  className="rounded-lg border border-brand-100 bg-brand-50 px-2 py-1 text-xs font-semibold text-brand-700 transition hover:bg-brand-100">
                  {v.label}
                </button>
              ))}
            </div>
            <textarea ref={bodyBox} value={smsBody} onChange={(e) => setSmsBody(e.target.value)} placeholder="Enter Sms Body, e.g. Dear Parent, {student_name} was absent on {date}. - {school_name}" className={`${inp} min-h-[120px]`} />
            <p className={`mt-1.5 text-xs font-medium ${chars > 160 ? "text-amber-600" : "text-slate-400"}`}>
              {chars} characters / {parts} SMS{parts === 1 ? "" : " segments"}
              {chars > 160 ? " — over one message; each segment is billed separately" : ""}
            </p>
            {hasVariables && (
              <p className="mt-1.5 text-xs text-slate-500" data-testid="sms-dlt-text">
                Register on DLT as: <span className="font-mono text-ink-700">{dltText(smsBody)}</span>
              </p>
            )}
          </div>
          <div>
            <Lbl>Sample Sms Body</Lbl>
            <textarea readOnly value={sampleBody} data-testid="sms-sample" placeholder="Filled in from the Sms Body, with sample details for each variable" className="min-h-[120px] w-full cursor-default rounded-xl border border-slate-200 bg-slate-50 px-3.5 py-2.5 text-sm text-ink-700 outline-none placeholder:text-slate-400" />
            <p className="mt-1.5 text-xs text-slate-400">Made from the Sms Body as you type: how the SMS reads with sample details.</p>
          </div>
        </div>
        <div className="mt-5 flex flex-wrap items-center justify-between gap-4 border-t border-slate-100 pt-5">
          <Check label="Enabled" checked={enabled} onChange={() => setEnabled((v) => !v)} />
          <div className="flex items-center gap-2">
            {editing && <button onClick={reset} className="inline-flex h-11 items-center rounded-xl border border-slate-200 px-5 text-sm font-semibold text-slate-700 transition hover:bg-slate-50">Cancel</button>}
            <button onClick={submit} disabled={store.saving} className="inline-flex h-11 items-center rounded-xl bg-emerald-600 px-8 text-sm font-semibold text-white transition hover:bg-emerald-700 disabled:opacity-60">{editing ? "Update" : "Submit"}</button>
          </div>
        </div>
      </section>

      {/* List */}
      <section className="rounded-2xl border border-slate-100 bg-white p-5 shadow-sm sm:p-6">
        <h2 className="mb-4 border-b border-slate-100 pb-3 text-base font-bold text-ink-900">All Sms Template List</h2>
        <div className="mb-3 flex flex-wrap items-center justify-between gap-3">
          <label className="flex items-center gap-2 text-sm text-slate-500">Show
            <select value={pageSize} onChange={(e) => { setPageSize(Number(e.target.value)); setPage(1); }} className="rounded-lg border border-slate-200 px-2 py-1.5 text-sm">{[10, 25, 50].map((n) => <option key={n} value={n}>{n}</option>)}</select> entries
          </label>
          <label className="flex items-center gap-2 text-sm text-slate-500">Search:<input value={query} onChange={(e) => { setQuery(e.target.value); setPage(1); }} className="rounded-lg border border-slate-200 px-3 py-1.5 text-sm" /></label>
        </div>
        <div className="overflow-x-auto rounded-xl border border-slate-100">
          <table className="w-full min-w-[560px] text-sm">
            <thead>
              <tr className="border-b border-slate-100 text-left text-xs font-semibold uppercase tracking-wide text-slate-400">
                <th className="px-4 py-3">Name</th><th className="px-4 py-3">DLT Id</th><th className="px-4 py-3">Create Date</th><th className="px-4 py-3">Enabled</th><th className="px-4 py-3 text-right">Actions</th>
              </tr>
            </thead>
            <tbody>
              {pageRows.length === 0 ? (
                <tr><td colSpan={5} className="px-4 py-10 text-center text-slate-400">{store.isLoading ? "Loading…" : store.isError ? "Couldn\'t load." : "No data available in table"}</td></tr>
              ) : pageRows.map((r) => (
                <tr key={r.id} className="border-b border-slate-50 last:border-0 hover:bg-slate-50/60">
                  <td className="px-4 py-3 font-medium text-ink-800">{r.name}</td>
                  <td className="px-4 py-3 font-mono text-xs text-ink-700">{r.dlt || "—"}</td>
                  <td className="px-4 py-3 text-ink-700">{r.createDate}</td>
                  <td className="px-4 py-3"><span className={`inline-flex rounded-full px-2.5 py-0.5 text-xs font-semibold ${r.enabled ? "bg-emerald-50 text-emerald-700" : "bg-slate-100 text-slate-500"}`}>{r.enabled ? "Yes" : "No"}</span></td>
                  <td className="px-4 py-3">
                    <div className="flex items-center justify-end gap-1">
                      <button onClick={() => edit(r)} title="Edit" aria-label="Edit" className="inline-grid h-8 w-8 place-items-center rounded-lg text-slate-400 transition hover:bg-brand-50 hover:text-brand-600"><Pencil className="h-4 w-4" /></button>
                      <button onClick={() => setConfirmId(r.id)} title="Delete" aria-label="Delete" className="inline-grid h-8 w-8 place-items-center rounded-lg text-rose-500 transition hover:bg-rose-50 hover:text-rose-600"><Trash2 className="h-4 w-4" /></button>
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

      {confirmId && (
        <ConfirmModal
          title="Delete SMS template"
          message="This removes the template. Sends that already used it are unaffected."
          confirmLabel="Delete"
          onClose={() => setConfirmId(null)}
          onConfirm={() => remove(confirmId)}
        />
      )}
      <Toast message={toast} />
    </div>
  );
}
