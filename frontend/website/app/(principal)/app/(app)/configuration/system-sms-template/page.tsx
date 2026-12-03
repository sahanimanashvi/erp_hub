"use client";

import { useMemo, useState } from "react";
import { ChevronDown, Lock, Pencil } from "lucide-react";
import { Toast, useToast } from "@principal/components/actions";
import { fmtCreated, useModuleRecords } from "@principal/lib/records";
import { PageTitle } from "@principal/components/shell/PageTitle";

const inp =
  "w-full rounded-xl border border-slate-200 px-3.5 py-2.5 text-sm text-ink-800 outline-none placeholder:text-slate-400 focus:border-brand-500 focus:ring-2 focus:ring-brand-100";

/** The events a system template can be for, as skolar_common/system_sms.py
 *  EVENTS has them (sheet round 10, BUG-43). ``automatic``: the school's
 *  automatic SMS for that event is worded by this template and carries its DLT
 *  id. The others have no automatic SMS yet, and the picker says so. */
const SYSTEM_EVENTS: { name: string; automatic: boolean; variables: string[] }[] = [
  { name: "New Admission", automatic: false, variables: [] },
  { name: "Fee Payment", automatic: true, variables: ["student_name", "amount_paid", "receipt_no", "balance", "invoice_title", "school_name"] },
  { name: "Attendance In", automatic: false, variables: [] },
  { name: "Attendance Out", automatic: false, variables: [] },
  { name: "Birthday", automatic: false, variables: [] },
  { name: "Leave Apply", automatic: true, variables: ["student_name", "leave_type", "from_date", "to_date", "school_name"] },
  { name: "Result Publish", automatic: true, variables: ["exam_name", "school_name"] },
  { name: "Student Absent", automatic: true, variables: ["student_name", "date", "school_name"] },
  { name: "Admission Enquiry", automatic: true, variables: ["parent_name", "student_name", "class_name", "school_name"] },
];
const SYSTEM_NAMES = SYSTEM_EVENTS.map((e) => e.name);
const NOT_AUTOMATIC = " (not sent automatically yet)";
function eventLabel(name: string): string {
  return SYSTEM_EVENTS.find((e) => e.name === name)?.automatic === false ? `${name}${NOT_AUTOMATIC}` : name;
}
/** Sample values for the preview, so a school sees the SMS as a parent will. */
const SAMPLE: Record<string, string> = {
  student_name: "Asha Verma", parent_name: "Mr. Verma", amount_paid: "₹5000", receipt_no: "RCPT-0042",
  balance: "₹0", invoice_title: "Term 1 fee", school_name: "Your school", leave_type: "Sick",
  from_date: "12 Nov 2026", to_date: "13 Nov 2026", exam_name: "Half Yearly", date: "2026-11-12", class_name: "Class 6",
};
function preview(body: string): string {
  return body.replace(/\{([a-z_][a-z0-9_]*)\}/g, (m, k: string) => SAMPLE[k] ?? m);
}

/** ``smsBody`` is the message the event actually sends. Submit used to save the
 *  name and the DLT id and throw the body away, so every stored system template
 *  was an empty shell that no trigger could use. */
type SysRowData = { name: string; dlt: string; smsBody: string; createDate: string; enabled: boolean; sample: string };

function stamp() {
  const d = new Date();
  const mon = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"][d.getMonth()] ?? "";
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${pad(d.getDate())} ${mon}, ${d.getFullYear()} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

function Sel({ value, onChange, options, placeholder, label = (o) => o }: { value: string; onChange: (v: string) => void; options: string[]; placeholder: string; label?: (o: string) => string }) {
  return (
    <div className="relative">
      <select value={value} onChange={(e) => onChange(e.target.value)} className={`${inp} appearance-none pr-9 ${value ? "" : "text-slate-400"}`}>
        <option value="">{placeholder}</option>
        {options.map((o) => <option key={o} value={o} className="text-ink-800">{label(o)}</option>)}
      </select>
      <ChevronDown className="pointer-events-none absolute right-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
    </div>
  );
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

export default function SystemSmsTemplatePage() {
  const [toast, notify] = useToast();
  // Persisted per school — Submit used to push into local state only.
  const store = useModuleRecords<SysRowData>("cfg-system-sms-template");
  const rows = useMemo(
    () => store.rows.map((r) => ({ id: r.id, created: fmtCreated(r.created_at), ...r.data })),
    [store.rows],
  );

  const [name, setName] = useState("");
  const [dlt, setDlt] = useState("");
  const [smsBody, setSmsBody] = useState("");
  const [enabled, setEnabled] = useState(true);
  const [editing, setEditing] = useState<string | null>(null);
  const event = SYSTEM_EVENTS.find((e) => e.name === name);

  const [pageSize, setPageSize] = useState(10);
  const [page, setPage] = useState(1);
  const [query, setQuery] = useState("");

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return rows.filter((r) => !q || [r.name, r.dlt, r.createDate].some((x) => x.toLowerCase().includes(q)));
  }, [rows, query]);
  const pageCount = Math.max(1, Math.ceil(filtered.length / pageSize));
  const safePage = Math.min(page, pageCount);
  const start = (safePage - 1) * pageSize;
  const pageRows = filtered.slice(start, start + pageSize);

  function reset() { setEditing(null); setName(""); setDlt(""); setSmsBody(""); setEnabled(true); }

  async function submit() {
    if (!name) return notify("Please select a system SMS template name");
    // One template per event: a second "Fee Payment" left it unclear which one the
    // event uses (sheet round 9, BUG-43).
    if (rows.some((r) => r.id !== editing && r.name === name)) {
      return notify(`“${name}” already has a template. Edit that one instead.`);
    }
    if (!dlt.trim()) return notify("DLT Template Id is required");
    if (!smsBody.trim()) return notify("Sms Body is required");
    const data: SysRowData = {
      name, dlt: dlt.trim(), smsBody: smsBody.trim(), createDate: stamp(), enabled, sample: smsBody.trim(),
    };
    try {
      if (editing) {
        await store.update({ id: editing, data });
        notify("System SMS template updated ✓");
      } else {
        await store.create(data);
        notify("System SMS template saved ✓");
      }
      reset();
    } catch (e) {
      notify(e instanceof Error ? e.message : "Couldn't save");
    }
  }

  function edit(r: { id: string; name: string; dlt: string; smsBody?: string; enabled: boolean }) {
    setEditing(r.id);
    setName(r.name); setDlt(r.dlt); setSmsBody(r.smsBody ?? ""); setEnabled(r.enabled);
    if (typeof window !== "undefined") window.scrollTo({ top: 0, behavior: "smooth" });
  }

  return (
    <div className="w-full space-y-6">
      <PageTitle>{"System SMS Templates"}</PageTitle>

      {/* Add */}
      <section className="rounded-2xl border border-slate-100 bg-white p-5 shadow-sm sm:p-6">
        <h2 className="mb-4 border-b border-slate-100 pb-3 text-base font-bold text-ink-900">Sms Template</h2>
        <div className="grid gap-4 sm:grid-cols-2">
          <div>
            <Lbl req>System SMS Template Name</Lbl>
            <Sel value={name} onChange={setName} label={eventLabel} options={SYSTEM_NAMES.filter((n) => n === name || !rows.some((r) => r.name === n && r.id !== editing))} placeholder="Select…" />
            {event && (
              <p data-testid="system-sms-event-note" className={`mt-1.5 text-xs ${event.automatic ? "text-slate-500" : "text-amber-700"}`}>
                {event.automatic
                  ? "Sent automatically: this wording and DLT id are used for this event's SMS while the template is enabled."
                  : "Not sent automatically yet: no automatic SMS goes out for this event, so this template is kept for your DLT records only."}
              </p>
            )}
          </div>
          <div><Lbl req>DLT Template Id</Lbl><input value={dlt} onChange={(e) => setDlt(e.target.value)} placeholder="Enter DLT Template Id" className={inp} /></div>
          <div>
            <Lbl req>Sms Body</Lbl>
            <textarea value={smsBody} onChange={(e) => setSmsBody(e.target.value)} placeholder="Enter Sms Body" className={`${inp} min-h-[120px]`} />
            {event?.automatic && event.variables.length > 0 && (
              <p data-testid="system-sms-placeholders" className="mt-1.5 text-xs text-slate-500">
                Write the text exactly as registered on DLT, with these in place of its variables:{" "}
                {event.variables.map((v) => <code key={v} className="mr-1 rounded bg-slate-100 px-1 py-0.5 text-[11px] text-ink-700">{`{${v}}`}</code>)}
              </p>
            )}
          </div>
          <div>
            <Lbl>Sample Sms Body</Lbl>
            <textarea disabled value={smsBody ? preview(smsBody) : ""} placeholder="How the SMS reads, with sample details" className="min-h-[120px] w-full cursor-not-allowed rounded-xl border border-slate-200 bg-slate-100 px-3.5 py-2.5 text-sm text-slate-500 outline-none placeholder:text-slate-400" />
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
          <table className="w-full min-w-[900px] text-sm">
            <thead>
              <tr className="border-b border-slate-100 text-left text-xs font-semibold uppercase tracking-wide text-slate-400">
                <th className="px-4 py-3">Name</th><th className="px-4 py-3">DLT Id</th><th className="px-4 py-3">Create Date</th><th className="px-4 py-3">Enabled</th><th className="px-4 py-3">Dlt Sms Template</th><th className="px-4 py-3 text-right">Actions</th>
              </tr>
            </thead>
            <tbody>
              {pageRows.length === 0 ? (
                <tr><td colSpan={6} className="px-4 py-10 text-center text-slate-400">{store.isLoading ? "Loading…" : store.isError ? "Couldn\'t load." : "No data available in table"}</td></tr>
              ) : pageRows.map((r) => (
                <tr key={r.id} className="border-b border-slate-50 last:border-0 hover:bg-slate-50/60">
                  <td className="px-4 py-3 font-medium text-ink-800">{eventLabel(r.name)}</td>
                  <td className="px-4 py-3 text-ink-700">{r.dlt}</td>
                  <td className="px-4 py-3 text-ink-700">{r.createDate}</td>
                  <td className="px-4 py-3"><span className={`inline-flex rounded-full px-2.5 py-0.5 text-xs font-semibold ${r.enabled ? "bg-emerald-50 text-emerald-700" : "bg-slate-100 text-slate-500"}`}>{r.enabled ? "Yes" : "No"}</span></td>
                  <td className="px-4 py-3 text-ink-700">{r.smsBody || r.sample || "—"}</td>
                  <td className="px-4 py-3">
                    <div className="flex items-center justify-end gap-1">
                      <button onClick={() => edit(r)} title="Edit" aria-label="Edit" className="inline-grid h-8 w-8 place-items-center rounded-lg text-slate-400 transition hover:bg-brand-50 hover:text-brand-600"><Pencil className="h-4 w-4" /></button>
                      {/* System templates back a school's automatic messages —
                          admission, fee receipt, attendance. Deleting one would
                          silently stop that event telling anybody, so they are
                          editable and disable-able, never removable. */}
                      <button
                        type="button"
                        disabled
                        title="Protected — system templates cannot be deleted"
                        aria-label="Protected — system templates cannot be deleted"
                        className="inline-grid h-8 w-8 place-items-center rounded-lg text-slate-300 transition hover:bg-slate-50 hover:text-slate-400"
                      >
                        <Lock className="h-4 w-4" />
                      </button>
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

      <Toast message={toast} />
    </div>
  );
}
