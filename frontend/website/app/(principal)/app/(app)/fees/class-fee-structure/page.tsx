"use client";

/**
 * Class Fee Structure — what one class pays in one session, from the fee engine.
 *
 * Reads the school's own fee structures (Fees → Fee Structure & Concessions).
 * It used to print the same six made-up heads ("Tuition Fee ₹2,500") for every
 * class of every school, whatever had been configured.
 */

import { useMemo, useState } from "react";
import Link from "@principal/link";
import { useQuery } from "@tanstack/react-query";
import { ChevronDown, Download, Loader2 } from "lucide-react";
import { api, type FeeFrequency } from "@skolar/api";
import { Toast, useToast, downloadCsv } from "@principal/components/actions";
import { PageTitle } from "@principal/components/shell/PageTitle";

const inp =
  "w-full rounded-xl border border-slate-200 px-3.5 py-2.5 text-sm text-ink-800 outline-none placeholder:text-slate-400 focus:border-brand-500 focus:ring-2 focus:ring-brand-100";

const FREQ_LABEL: Record<FeeFrequency, string> = {
  ONE_TIME: "One time", MONTHLY: "Monthly", QUARTERLY: "Quarterly",
  HALF_YEARLY: "Half-yearly", YEARLY: "Yearly", CUSTOM: "Instalments",
};
// The same table the fee engine bills by (payment-service fee_engine.PERIODS_PER_YEAR).
const PER_YEAR: Partial<Record<FeeFrequency, number>> = {
  ONE_TIME: 1, MONTHLY: 12, QUARTERLY: 4, HALF_YEARLY: 2, YEARLY: 1,
};
const inr = (n: number) => `₹${n.toLocaleString("en-IN", { maximumFractionDigits: 2 })}`;

function Sel({ value, onChange, children }: { value: string; onChange: (v: string) => void; children: React.ReactNode }) {
  return (
    <div className="relative">
      <select value={value} onChange={(e) => onChange(e.target.value)} className={`${inp} appearance-none pr-9 ${value ? "" : "text-slate-400"}`}>
        {children}
      </select>
      <ChevronDown className="pointer-events-none absolute right-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
    </div>
  );
}
function Lbl({ children }: { children: React.ReactNode }) {
  return <label className="mb-1.5 block text-sm font-semibold text-slate-700">{children}</label>;
}

export default function ClassFeeStructurePage() {
  const [toast, notify] = useToast();
  const [yearId, setYearId] = useState("");
  const [classId, setClassId] = useState("");

  const yearsQ = useQuery({ queryKey: ["academic-years"], queryFn: () => api.academicYears() });
  const classesQ = useQuery({ queryKey: ["classes"], queryFn: () => api.classes() });
  const sectionsQ = useQuery({ queryKey: ["sections"], queryFn: () => api.sections() });
  const structuresQ = useQuery({ queryKey: ["fee-structures", "all"], queryFn: () => api.feeStructures() });

  const years = yearsQ.data?.items ?? [];
  const classes = classesQ.data?.items ?? [];
  const yearName = years.find((y) => y.id === yearId)?.name ?? "";
  const className = classes.find((c) => c.id === classId)?.name ?? "";
  const sectionName = (id: string | null) => (sectionsQ.data?.items ?? []).find((s) => s.id === id)?.name;

  // A structure applies to this class and session when it names them, or leaves
  // them open (a school-wide head has no class; an evergreen one has no session).
  const rows = useMemo(
    () => (structuresQ.data ?? [])
      .filter((s) => s.is_active)
      .filter((s) => (s.class_id === null || s.class_id === classId) && (s.academic_year_id === null || s.academic_year_id === yearId))
      .map((s) => {
        const amount = Number(s.amount) || 0;
        const perYear = s.frequency === "CUSTOM"
          ? s.installments.reduce((n, i) => n + (Number(i.amount) || 0), 0)
          : amount * (PER_YEAR[s.frequency] ?? 1);
        const scope = [
          s.section_id ? `Section ${sectionName(s.section_id) ?? ""}`.trim() : null,
          s.student_category ? `${s.student_category} only` : null,
          s.class_id === null ? "All classes" : null,
        ].filter(Boolean).join(" · ");
        return { id: s.id, head: s.component_name ?? "—", frequency: FREQ_LABEL[s.frequency], amount, perYear, scope };
      }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [structuresQ.data, classId, yearId, sectionsQ.data],
  );
  const total = rows.reduce((n, r) => n + r.perYear, 0);

  function exportCsv() {
    const headers = ["#", "Fee Head", "Frequency", "Amount", "Per year", "Applies to"];
    const body: (string | number)[][] = rows.map((r, i) => [i + 1, r.head, r.frequency, r.amount, r.perYear, r.scope || "This class"]);
    body.push(["", "", "", "Total", total, ""]);
    downloadCsv(`class-fee-structure-${className}-${yearName}`.replace(/[^\w-]+/g, "-"), headers, body);
    notify("Fee structure exported ✓");
  }

  return (
    <div className="w-full space-y-6">
      <PageTitle>{"Fee Structure"}</PageTitle>

      <section className="rounded-2xl border border-slate-100 bg-white p-5 shadow-sm sm:p-6">
        <h2 className="mb-4 border-b border-slate-100 pb-3 text-base font-bold text-ink-900">Search Fee Structure</h2>
        <div className="grid gap-4 sm:grid-cols-2">
          <div>
            <Lbl>Session</Lbl>
            <Sel value={yearId} onChange={setYearId}>
              <option value="">Select…</option>
              {years.map((y) => <option key={y.id} value={y.id} className="text-ink-800">{y.name}{y.is_current ? " (current)" : ""}</option>)}
            </Sel>
          </div>
          <div>
            <Lbl>Class</Lbl>
            <Sel value={classId} onChange={setClassId}>
              <option value="">Select…</option>
              {classes.map((c) => <option key={c.id} value={c.id} className="text-ink-800">{c.name}</option>)}
            </Sel>
          </div>
        </div>
      </section>

      {yearId && classId && (
        <section className="rounded-2xl border border-slate-100 bg-white p-5 shadow-sm sm:p-6">
          <div className="mb-4 flex flex-wrap items-center justify-between gap-3 border-b border-slate-100 pb-3">
            <h2 className="text-base font-bold text-ink-900">Fee Structure <span className="font-normal text-slate-400">· {className} · {yearName}</span></h2>
            <button onClick={exportCsv} disabled={rows.length === 0} className="inline-flex h-10 items-center gap-2 rounded-xl border border-slate-200 bg-white px-4 text-sm font-semibold text-slate-700 transition hover:bg-slate-50 disabled:opacity-50"><Download className="h-4 w-4" /> Export</button>
          </div>
          {structuresQ.isLoading ? (
            <div className="flex justify-center py-8"><Loader2 className="h-5 w-5 animate-spin text-slate-300" /></div>
          ) : rows.length === 0 ? (
            <p className="py-8 text-center text-sm text-slate-500">
              No fee is set for {className} in {yearName}. Set one up in{" "}
              <Link href="/setup/fee-structure" className="font-semibold text-brand-700 hover:underline">Fee Structure &amp; Concessions</Link>.
            </p>
          ) : (
            <>
              <div className="overflow-x-auto rounded-xl border border-slate-100">
                <table className="w-full text-sm">
                  <thead>
                    <tr className="border-b border-slate-100 text-left text-xs font-semibold uppercase tracking-wide text-slate-400">
                      <th className="px-4 py-3">#</th><th className="px-4 py-3">Fee Head</th><th className="px-4 py-3">Frequency</th>
                      <th className="px-4 py-3 text-right">Amount</th><th className="px-4 py-3 text-right">Per year</th><th className="px-4 py-3">Applies to</th>
                    </tr>
                  </thead>
                  <tbody>
                    {rows.map((r, i) => (
                      <tr key={r.id} className="border-b border-slate-50 last:border-0 hover:bg-slate-50/60">
                        <td className="px-4 py-3 text-slate-500">{i + 1}</td>
                        <td className="px-4 py-3 font-medium text-ink-800">{r.head}</td>
                        <td className="px-4 py-3 text-ink-700">{r.frequency}</td>
                        <td className="px-4 py-3 text-right tabular-nums text-ink-700">{inr(r.amount)}</td>
                        <td className="px-4 py-3 text-right tabular-nums text-ink-700">{inr(r.perYear)}</td>
                        <td className="px-4 py-3 text-xs text-slate-500">{r.scope || "This class"}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              <div className="mt-3 text-right text-sm font-bold text-ink-900">Total per year: {inr(total)}</div>
            </>
          )}
        </section>
      )}

      <Toast message={toast} />
    </div>
  );
}
