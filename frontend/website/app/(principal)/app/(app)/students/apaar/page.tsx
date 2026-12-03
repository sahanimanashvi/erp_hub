"use client";

import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api, type ApaarImportResult, type ApaarState, type ApaarStudent } from "@skolar/api";
import { FileSpreadsheet, FileUp, Save } from "lucide-react";
import { Toast, useToast } from "@principal/components/actions";
import { btnGhost, btnPrimary, downloadCsv, errText, Failed, Field, Heading, inp, Loading, Panel, today } from "@principal/lib/ledger-ui";

const STATE: Record<ApaarState, { label: string; tone: string }> = {
  ok: { label: "Has APAAR", tone: "bg-emerald-50 text-emerald-700" }, missing: { label: "No APAAR", tone: "bg-slate-100 text-slate-600" },
  invalid: { label: "Not 12 digits", tone: "bg-rose-50 text-rose-700" }, duplicate: { label: "Same ID as another", tone: "bg-rose-50 text-rose-700" },
};

/** Read "admission_no, apaar" rows from a CSV the portal returns (any column order, with a header naming them). */
function parseCsv(textIn: string): Array<{ admission_no: string; apaar: string }> {
  const lines = textIn.split(/\r?\n/).map((l) => l.split(",").map((c) => c.trim().replace(/^"|"$/g, ""))).filter((l) => l.some(Boolean));
  if (!lines.length) return [];
  const head = lines[0]!.map((h) => h.toLowerCase());
  const adm = head.findIndex((h) => h.includes("admission"));
  const ap = head.findIndex((h) => h.includes("apaar"));
  const rows = adm >= 0 && ap >= 0 ? lines.slice(1) : lines;
  return rows.map((r) => ({ admission_no: r[adm >= 0 ? adm : 0] ?? "", apaar: r[ap >= 0 ? ap : 1] ?? "" })).filter((r) => r.admission_no);
}

/**
 * APAAR IDs: coverage by class (or batch), the IDs that cannot be right, parents' consent, the students still without
 * an ID with what the UDISE+ portal asks for to generate one, and IDs taken in bulk from the portal's file.
 */
export default function ApaarPage() {
  const qc = useQueryClient();
  const [toast, notify] = useToast();
  const [groupId, setGroupId] = useState("");
  const [state, setState] = useState("");
  const q = useQuery({ queryKey: ["apaar", groupId, state], queryFn: () => api.apaarCoverage({ groupId, state }) });
  const [edits, setEdits] = useState<Record<string, { apaar: string; consent_on: string }>>({});
  const save = useMutation({
    mutationFn: ({ s, e }: { s: ApaarStudent; e: { apaar: string; consent_on: string } }) => api.setApaar(s.id, { apaar: e.apaar.trim() || null, consent_on: e.consent_on || null }),
    onSuccess: (r) => { setEdits((x) => { const n = { ...x }; delete n[r.id]; return n; }); qc.invalidateQueries({ queryKey: ["apaar"] }); notify(`${r.name}: saved`); },
    onError: (e) => notify(errText(e, "Could not save")),
  });
  const [importing, setImporting] = useState<{ rows: Array<{ admission_no: string; apaar: string }>; result: ApaarImportResult } | null>(null);
  const preview = useMutation({ mutationFn: (rows: Array<{ admission_no: string; apaar: string }>) => api.importApaar(rows).then((result) => ({ rows, result })),
    onSuccess: setImporting, onError: (e) => notify(errText(e, "Could not read the file")) });
  const commit = useMutation({ mutationFn: () => api.importApaar(importing!.rows, true),
    onSuccess: (r) => { setImporting(null); qc.invalidateQueries({ queryKey: ["apaar"] }); notify(`APAAR IDs saved for ${r.to_update.length} student${r.to_update.length === 1 ? "" : "s"}`); },
    onError: (e) => notify(errText(e, "Could not import")) });
  const d = q.data;
  const s = d?.summary;
  const missing = (d?.students ?? []).filter((x) => x.state === "missing");

  return (
    <div className="w-full space-y-5">
      <Heading title="APAAR IDs"
        action={<div className="flex gap-2">
          <label className={`${btnGhost} cursor-pointer`}><FileUp className="h-4 w-4" /> Import IDs
            <input type="file" accept=".csv,text/csv" className="sr-only" onChange={async (e) => { const f = e.target.files?.[0]; e.target.value = ""; if (f) preview.mutate(parseCsv(await f.text())); }} />
          </label>
          <button type="button" disabled={!missing.length} className={btnGhost} onClick={() => downloadCsv("apaar-to-generate", ["Admission no", "Name", "Class / batch", "Date of birth", "Gender", "Father", "Mother", "Category", "PEN", "Aadhaar (last 4)", "Consent on"],
            missing.map((x) => [x.admission_no ?? "", x.name, x.group ?? "", x.date_of_birth ?? "", x.gender ?? "", x.father ?? "", x.mother ?? "", x.category ?? "", x.pen ?? "", x.aadhaar_last4 ?? "", x.consent_on ?? ""]))}>
            <FileSpreadsheet className="h-4 w-4" /> Students without APAAR
          </button>
        </div>} />
      {s && (
        <div className="grid gap-3 sm:grid-cols-5">
          {[["Students", s.students], ["Have APAAR", `${s.ok}${s.coverage_pct !== null ? ` (${s.coverage_pct}%)` : ""}`], ["Without", s.missing], ["Cannot be right", s.problem], ["Consent recorded", s.consent]].map(([k, v]) => (
            <div key={k as string} className="rounded-2xl border border-slate-100 bg-white p-4 shadow-sm"><p className="text-xs font-medium text-slate-500">{k}</p><p className={`mt-1 text-xl font-bold ${k === "Cannot be right" && Number(v) > 0 ? "text-rose-600" : "text-ink-900"}`}>{v}</p></div>
          ))}
        </div>
      )}
      {importing && (
        <Panel title="Import preview" action={<div className="flex gap-2"><button type="button" onClick={() => setImporting(null)} className={btnGhost}>Cancel</button>
          <button type="button" disabled={importing.result.problem_count > 0 || !importing.result.to_update.length || commit.isPending} onClick={() => commit.mutate()} className={btnPrimary}><Save className="h-4 w-4" /> Save {importing.result.to_update.length}</button></div>}>
          <p className="text-sm text-slate-600">{importing.result.to_update.length} to save · {importing.result.unchanged} already match{importing.result.problem_count ? ` · ${importing.result.problem_count} to fix in the file first` : ""}</p>
          {importing.result.problems.length > 0 && <ul className="mt-2 list-disc space-y-0.5 pl-5 text-sm text-rose-700">{importing.result.problems.slice(0, 20).map((p) => <li key={p}>{p}</li>)}</ul>}
          {importing.result.to_update.length > 0 && <ul className="mt-2 space-y-0.5 text-sm">{importing.result.to_update.slice(0, 20).map((x) => <li key={x.student_id}>{x.name} ({x.admission_no}): <b className="font-mono">{x.apaar}</b>{x.replaces ? <span className="text-amber-700"> replaces {x.replaces}</span> : null}</li>)}</ul>}
          <p className="mt-2 text-xs text-slate-500">The file needs columns for the admission number and the APAAR ID.</p>
        </Panel>
      )}
      <Panel>
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label="Class or batch"><select value={groupId} onChange={(e) => setGroupId(e.target.value)} className={inp}><option value="">All</option>{(d?.groups ?? []).filter((g) => g.group_id).map((g) => <option key={g.group_id!} value={g.group_id!}>{g.group} · {g.ok}/{g.students}</option>)}</select></Field>
          <Field label="Show"><select value={state} onChange={(e) => setState(e.target.value)} className={inp}><option value="">Everyone</option><option value="missing">Without APAAR</option><option value="problem">IDs that cannot be right</option><option value="ok">With APAAR</option></select></Field>
        </div>
      </Panel>
      <Panel>
        {q.isLoading ? <Loading /> : q.isError ? <Failed error={q.error} /> : !d?.students.length ? <p className="py-6 text-center text-sm text-slate-500">Nobody to show.</p> : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[820px] text-sm">
              <thead><tr className="bg-slate-50 text-left text-xs font-semibold text-slate-500"><th className="rounded-l-xl px-3 py-3">Student</th><th className="px-2 py-3">Status</th><th className="px-2 py-3">APAAR ID</th><th className="px-2 py-3">Consent on</th><th className="rounded-r-xl px-2 py-3" /></tr></thead>
              <tbody className="divide-y divide-slate-100">
                {d.students.map((x) => {
                  const e = edits[x.id] ?? { apaar: x.apaar ?? "", consent_on: x.consent_on ?? "" };
                  const dirty = e.apaar !== (x.apaar ?? "") || e.consent_on !== (x.consent_on ?? "");
                  const bad = !!e.apaar.trim() && !/^\d{12}$/.test(e.apaar.replace(/[\s-]/g, ""));
                  return (
                    <tr key={x.id}>
                      <td className="px-3 py-2"><span className="font-medium text-ink-900">{x.name}</span><span className="block text-xs text-slate-400">{x.admission_no} · {x.group ?? "No class"}{x.date_of_birth ? ` · born ${x.date_of_birth}` : ""}</span></td>
                      <td className="px-2 py-2"><span className={`rounded-full px-2 py-0.5 text-xs font-semibold ${STATE[x.state].tone}`}>{STATE[x.state].label}</span></td>
                      <td className="px-2 py-2"><input value={e.apaar} onChange={(ev) => setEdits({ ...edits, [x.id]: { ...e, apaar: ev.target.value } })} inputMode="numeric" maxLength={20} aria-label={`${x.name} APAAR ID`}
                        className={`h-9 w-40 rounded-lg border px-2 font-mono text-sm ${bad ? "border-rose-300 bg-rose-50" : dirty ? "border-amber-300 bg-amber-50" : "border-slate-200"}`} /></td>
                      <td className="px-2 py-2"><input type="date" value={e.consent_on} max={today()} onChange={(ev) => setEdits({ ...edits, [x.id]: { ...e, consent_on: ev.target.value } })} aria-label={`${x.name} consent date`} className="h-9 rounded-lg border border-slate-200 px-2 text-sm" /></td>
                      <td className="px-2 py-2 text-right">{dirty && <button type="button" disabled={bad || save.isPending} onClick={() => save.mutate({ s: x, e })} className="rounded-lg px-2.5 py-1 text-xs font-semibold text-brand-700 hover:bg-brand-50 disabled:opacity-50">Save</button>}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
        <p className="mt-3 text-xs text-slate-500">An APAAR ID is 12 digits. Generate them on the UDISE+ portal (schools) or through the institution&apos;s APAAR login (colleges), with a parent&apos;s consent, then import the file it returns.</p>
      </Panel>
      <Toast message={toast} />
    </div>
  );
}
