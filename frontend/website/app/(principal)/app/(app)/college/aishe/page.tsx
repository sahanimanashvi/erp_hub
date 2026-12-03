"use client";

import { useEffect, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api, type AisheProfile } from "@skolar/api";
import { AlertTriangle, CheckCircle2, CircleDashed, FileSpreadsheet, Save, XCircle } from "lucide-react";
import { Toast, useToast } from "@principal/components/actions";
import { btnGhost, downloadCsv, errText, Failed, Field, Heading, inp, Loading, money, Panel } from "@principal/lib/ledger-ui";

const STATUS = {
  available: { icon: CheckCircle2, tone: "text-emerald-600", label: "Available" },
  partial: { icon: CircleDashed, tone: "text-amber-600", label: "Partial" },
  missing: { icon: XCircle, tone: "text-rose-600", label: "Not held" },
} as const;
const EMPTY: AisheProfile = { aishe_code: null, institution_type: null, management: null, affiliating_university: null, established_year: null, address: null, district: null, state: null, pin: null };

function GenderTable({ head, rows }: { head: string; rows: Array<{ label: string; male: number; female: number; other: number; unspecified: number }> }) {
  return (
    <table className="w-full text-sm">
      <thead><tr className="bg-slate-50 text-left text-xs font-semibold text-slate-500"><th className="rounded-l-xl px-3 py-2">{head}</th><th className="px-2 py-2 text-right">Male</th><th className="px-2 py-2 text-right">Female</th><th className="px-2 py-2 text-right">Other</th><th className="px-2 py-2 text-right">Not recorded</th><th className="rounded-r-xl px-3 py-2 text-right">Total</th></tr></thead>
      <tbody className="divide-y divide-slate-100">
        {rows.map((r) => <tr key={r.label}><td className="px-3 py-1.5">{r.label}</td>{[r.male, r.female, r.other, r.unspecified].map((n, i) => <td key={i} className={`px-2 py-1.5 text-right tabular-nums ${i === 3 && n ? "text-amber-700" : ""}`}>{n}</td>)}<td className="px-3 py-1.5 text-right font-semibold tabular-nums">{r.male + r.female + r.other + r.unspecified}</td></tr>)}
      </tbody>
    </table>
  );
}

/**
 * AISHE readiness: what the college could put on its All India Survey on Higher Education return, block by block, and
 * every figure the ERP can work out, ready to be transcribed onto the AISHE portal.
 */
export default function AishePage() {
  const qc = useQueryClient();
  const [toast, notify] = useToast();
  const [year, setYear] = useState("");
  const q = useQuery({ queryKey: ["college", "aishe", year], queryFn: () => api.aisheReadiness(year || undefined) });
  const naacYears = useQuery({ queryKey: ["college", "naac", ""], queryFn: () => api.naacReport() });
  useEffect(() => { if (!year && q.data) setYear(q.data.year); }, [year, q.data]);
  const [p, setP] = useState<AisheProfile>(EMPTY);
  useEffect(() => { if (q.data) setP({ ...EMPTY, ...q.data.profile }); }, [q.data]);
  const save = useMutation({ mutationFn: () => api.saveAisheProfile(p), onSuccess: () => { qc.invalidateQueries({ queryKey: ["college", "aishe"] }); notify("Identification saved"); },
    onError: (e) => notify(errText(e, "Could not save")) });
  const d = q.data;
  const text = (k: keyof AisheProfile, label: string, ph = "") => (
    <Field label={label}><input value={(p[k] as string | null) ?? ""} onChange={(e) => setP({ ...p, [k]: e.target.value || null })} placeholder={ph} className={inp} /></Field>
  );
  const exportAll = () => {
    if (!d) return;
    const g = (r: { male: number; female: number; other: number; unspecified: number }) => [r.male, r.female, r.other, r.unspecified, r.male + r.female + r.other + r.unspecified];
    downloadCsv(`aishe-${d.year}`, ["Block", "Row", "Male", "Female", "Other", "Not recorded", "Total"], [
      ...d.enrolment.map((r) => ["Enrolment", `${r.programme} · year ${r.year_of_study}`, ...g(r)]),
      ...d.category.map((r) => ["Social category", r.category, ...g(r)]),
      ...d.minority.map((r) => ["Minority", r.group, ...g(r)]),
      ...d.teaching_staff.map((r) => ["Teaching staff", r.designation, ...g(r)]),
      ["Non-teaching staff", "All", ...g(d.non_teaching_staff)],
      ...d.foreign.map((r) => ["Foreign students", r.country, "", "", "", "", r.students]),
      ...d.results.map((r) => ["Final-year results", `${r.programme}: appeared ${r.appeared}, passed ${r.passed}, 60%+ ${r.passed_60}`, "", r.female_passed, "", "", r.passed]),
    ]);
  };

  return (
    <div className="w-full space-y-5">
      <Heading title="AISHE"
        action={d ? <button type="button" onClick={exportAll} className={btnGhost}><FileSpreadsheet className="h-4 w-4" /> Excel</button> : undefined} />
      {q.isLoading ? <Loading /> : q.isError ? <Failed error={q.error} /> : d && (
        <>
          <p className="flex items-start gap-2 rounded-xl bg-amber-50 px-4 py-3 text-sm text-amber-800"><AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" /> {d.disclaimer}</p>
          <Panel>
            <div className="flex flex-wrap items-end justify-between gap-3">
              <div className="w-56"><Field label="Survey year"><select value={year} onChange={(e) => setYear(e.target.value)} className={inp}>{(naacYears.data?.years ?? [d.year]).map((y) => <option key={y} value={y}>{y}</option>)}</select></Field></div>
              <p className="text-sm text-slate-600"><b className="text-ink-900">{d.blocks_available}</b> of {d.blocks_total} blocks ready to file · {d.students_on_roll} students on roll</p>
            </div>
          </Panel>
          <Panel title="Readiness">
            <ul className="divide-y divide-slate-100">
              {d.blocks.map((b) => {
                const s = STATUS[b.status];
                return <li key={b.key} className="flex items-start gap-3 py-2.5"><s.icon className={`mt-0.5 h-5 w-5 shrink-0 ${s.tone}`} aria-label={s.label} /><div><p className="font-medium text-ink-900">{b.label}</p><p className="text-sm text-slate-500">{b.note}</p></div></li>;
              })}
            </ul>
          </Panel>
          <Panel title="Institution identification" action={<button type="button" disabled={save.isPending} onClick={() => save.mutate()} className={btnGhost}><Save className="h-4 w-4" /> Save</button>}>
            <div className="grid gap-3 sm:grid-cols-3">
              {text("aishe_code", "AISHE code", "C-12345")}{text("institution_type", "Type", "Affiliated college")}{text("management", "Management", "Private unaided")}
              {text("affiliating_university", "Affiliating university")}
              <Field label="Year established"><input inputMode="numeric" value={p.established_year ?? ""} onChange={(e) => setP({ ...p, established_year: e.target.value ? Number(e.target.value) || null : null })} className={inp} /></Field>
              {text("state", "State")}{text("district", "District")}{text("pin", "PIN code")}
              <div className="sm:col-span-3">{text("address", "Address")}</div>
            </div>
          </Panel>
          <Panel title="Enrolment by programme and year of study">
            {d.enrolment.length ? <GenderTable head="Programme · year" rows={d.enrolment.map((r) => ({ ...r, label: `${r.programme} · year ${r.year_of_study}` }))} /> : <p className="text-sm text-slate-500">Nobody is studying in a batch.</p>}
          </Panel>
          <div className="grid gap-5 xl:grid-cols-2">
            <Panel title="By social category"><GenderTable head="Category" rows={d.category.map((r) => ({ ...r, label: r.category }))} /></Panel>
            <Panel title="Minority students"><GenderTable head="Group" rows={d.minority.map((r) => ({ ...r, label: r.group }))} /></Panel>
          </div>
          <Panel title="Final-year results">
            {d.results.length === 0 ? <p className="text-sm text-slate-500">No final-year results were published in {d.year}.</p> : (
              <table className="w-full text-sm">
                <thead><tr className="bg-slate-50 text-left text-xs font-semibold text-slate-500"><th className="rounded-l-xl px-3 py-2">Programme</th><th className="px-2 py-2 text-right">Appeared</th><th className="px-2 py-2 text-right">Passed</th><th className="px-2 py-2 text-right">60% or more</th><th className="rounded-r-xl px-3 py-2 text-right">Women passed</th></tr></thead>
                <tbody className="divide-y divide-slate-100">{d.results.map((r) => <tr key={r.programme}><td className="px-3 py-1.5">{r.programme}</td><td className="px-2 py-1.5 text-right tabular-nums">{r.appeared}</td><td className="px-2 py-1.5 text-right tabular-nums">{r.passed}</td><td className="px-2 py-1.5 text-right tabular-nums">{r.passed_60}</td><td className="px-3 py-1.5 text-right tabular-nums">{r.female_passed} of {r.female_appeared}</td></tr>)}</tbody>
              </table>
            )}
          </Panel>
          <div className="grid gap-5 xl:grid-cols-2">
            <Panel title="Teaching staff">{d.teaching_staff.length ? <GenderTable head="Designation" rows={d.teaching_staff.map((r) => ({ ...r, label: r.designation }))} /> : <p className="text-sm text-slate-500">No staff are assigned to teach a course yet.</p>}</Panel>
            <Panel title="Non-teaching staff"><GenderTable head="Staff" rows={[{ ...d.non_teaching_staff, label: "All non-teaching" }]} /></Panel>
          </div>
          <div className="grid gap-5 xl:grid-cols-3">
            <Panel title="Foreign students, by nationality">{d.foreign.length ? <ul className="space-y-1 text-sm">{d.foreign.map((f) => <li key={f.country} className="flex justify-between"><span>{f.country}</span><b>{f.students}</b></li>)}</ul> : <p className="text-sm text-slate-500">None recorded.</p>}</Panel>
            <Panel title="Infrastructure"><ul className="space-y-1 text-sm"><li className="flex justify-between"><span>Hostel rooms</span><b>{d.infrastructure.hostel_rooms}</b></li><li className="flex justify-between"><span>Library titles</span><b>{d.infrastructure.library_titles}</b></li><li className="flex justify-between"><span>Library volumes</span><b>{d.infrastructure.library_volumes}</b></li></ul></Panel>
            <Panel title={`Money, ${d.year}`}><ul className="space-y-1 text-sm"><li className="flex justify-between"><span>Fees billed</span><b>{money(d.finance.fees_billed)}</b></li><li className="flex justify-between"><span>Fees collected</span><b>{money(d.finance.fees_collected)}</b></li><li className="flex justify-between"><span>Capital works completed</span><b>{money(d.finance.capital_works)}</b></li></ul></Panel>
          </div>
        </>
      )}
      <Toast message={toast} />
    </div>
  );
}
