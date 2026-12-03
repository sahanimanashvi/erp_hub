"use client";

import { Suspense, useEffect, useMemo, useState } from "react";
import Link from "@principal/link";
import { useSearchParams } from "@principal/navigation";
import { useQuery } from "@tanstack/react-query";
import { api } from "@skolar/api";
import { Info, Printer } from "lucide-react";
import { useSchools } from "@principal/lib/schools";
import { btnGhost, Field, Heading, inp, Loading, money, Panel, Select } from "@principal/lib/ledger-ui";
import { useFeePlanNames } from "@principal/lib/fees";
import { SearchSelect } from "@principal/components/SearchSelect";
import { compareClasses } from "@principal/lib/class-order";

/**
 * Fee Estimator: what a year at the school costs for a class, from the school's fee structures, to share with a
 * family while they enquire. Optional fees (transport, hostel) are added only when ticked; a fee plan picks that
 * plan's own fees where the school has priced them. Printable for the parent.
 *
 * The plan is the school's own list (Setup > Fee Plans), the one Student Admission's "Fee Plan" field picks
 * from, not the caste category (General, OBC, SC…) the admission form also asks: that is not what fees are set
 * by (Principal BUG-014).
 */

const CAT_LABEL: Record<string, string> = { transport: "Transport", hostel: "Hostel", mess: "Mess", optional: "Optional", activity: "Activities", uniform: "Uniform", books: "Books" };

export default function FeeEstimatorPage() {
  return (
    <Suspense fallback={<Loading />}>
      <Estimator />
    </Suspense>
  );
}

function Estimator() {
  const params = useSearchParams();
  const { active } = useSchools();
  const yearsQ = useQuery({ queryKey: ["academic-years"], queryFn: () => api.academicYears() });
  const year = (yearsQ.data?.items ?? []).find((y) => y.is_current);
  // The current session's classes; all classes when none are tied to it (classes made before sessions were).
  const classesQ = useQuery({
    queryKey: ["classes", "estimator", year?.id ?? "all"],
    queryFn: async () => {
      const own = year ? await api.classes(year.id) : null;
      return own && own.items.length ? own : api.classes();
    },
    enabled: yearsQ.isFetched,
  });
  const classes = [...(classesQ.data?.items ?? [])].sort(compareClasses);
  const [classId, setClassId] = useState("");
  const [category, setCategory] = useState("");
  const feePlans = useFeePlanNames();
  const [extras, setExtras] = useState<string[]>([]);
  // The school's fee plans, as Student Admission offers them, plus any other plan a fee is priced for.
  const structuresQ = useQuery({
    queryKey: ["fee-structures", "estimator-categories", year?.id ?? "all"],
    queryFn: () => api.feeStructures(year ? { academic_year_id: year.id } : {}),
    enabled: yearsQ.isFetched,
  });
  const categoryOptions = useMemo(() => {
    const names = [...feePlans];
    for (const s of structuresQ.data ?? []) {
      const c = (s.student_category ?? "").trim();
      if (c && !names.some((n) => n.toLowerCase() === c.toLowerCase())) names.push(c);
    }
    return names.map((n) => ({ value: n, label: n }));
  }, [feePlans, structuresQ.data]);
  const [child, setChild] = useState(params.get("child") ?? "");

  // Opened from an enquiry with ?class=<name>: pick that class.
  useEffect(() => {
    const want = (params.get("class") ?? "").trim().toLowerCase();
    if (!classId && want && classes.length) {
      const c = classes.find((x) => x.name.trim().toLowerCase() === want);
      if (c) setClassId(c.id);
    }
  }, [params, classes, classId]);

  const q = useQuery({
    queryKey: ["fee-estimate", classId, year?.id, category, extras],
    queryFn: () => api.feeEstimate({ class_id: classId, academic_year_id: year?.id, student_category: category || undefined, include: extras }),
    enabled: !!classId,
  });
  const e = q.data;
  const cls = classes.find((c) => c.id === classId);
  const shown = (e?.lines ?? []).filter((l) => l.included);
  const beforeTotal = (e?.before_admission ?? []).reduce((s, x) => s + x.amount, 0);

  return (
    <div className="w-full space-y-5">
      <Heading
        title="Fee Calculator"
        action={
          e?.has_structures && (
            <button type="button" onClick={() => window.print()} className={`${btnGhost} print:hidden`}>
              <Printer className="h-4 w-4" /> Print for the parent
            </button>
          )
        }
      />
      <Panel>
        <div className="grid gap-3 print:hidden sm:grid-cols-2 lg:grid-cols-4">
          <Field label="Class">
            <Select value={classId} onChange={setClassId}>
              <option value="">Choose a class…</option>
              {classes.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                </option>
              ))}
            </Select>
          </Field>
          <Field label="Fee plan" hint="As on Student Admission. Leave blank for the general fees">
            <SearchSelect value={category} onChange={setCategory} options={categoryOptions} placeholder="General fees (no plan)" emptyText="No such fee plan" />
          </Field>
          <Field label="Child's name (for the printout)">
            <input value={child} onChange={(ev) => setChild(ev.target.value)} maxLength={120} className={inp} />
          </Field>
          {e && e.optional_categories.length > 0 && (
            <div>
              <span className="mb-1.5 block text-sm font-semibold text-slate-700">Add</span>
              <div className="flex flex-wrap gap-3 pt-2">
                {e.optional_categories.map((c) => (
                  <label key={c} className="flex items-center gap-1.5 text-sm text-ink-800">
                    <input type="checkbox" checked={extras.includes(c)} onChange={(ev) => setExtras(ev.target.checked ? [...extras, c] : extras.filter((x) => x !== c))} />
                    {CAT_LABEL[c] ?? c}
                  </label>
                ))}
              </div>
            </div>
          )}
        </div>
      </Panel>

      {!classId ? (
        <p className="text-sm text-slate-500">Choose a class to see its fees.</p>
      ) : q.isLoading ? (
        <Loading />
      ) : e && !e.has_structures ? (
        <Panel>
          <p className="text-sm text-slate-600">
            No fee structure is set for {cls?.name ?? "this class"} yet. Set the fees in{" "}
            <Link href="/setup/fee-structure" className="font-semibold text-brand-700 underline">
              Fees &gt; Concessions
            </Link>{" "}
            and the estimate appears here.
          </p>
        </Panel>
      ) : e ? (
        <Panel title={`${active.name} · fees for ${cls?.name ?? ""}${year ? `, session ${year.name}` : ""}${child ? ` · ${child}` : ""}`}>
          <div className="overflow-x-auto">
            <table className="w-full min-w-[640px] text-sm">
              <thead>
                <tr className="bg-slate-50 text-left text-xs font-semibold text-slate-500">
                  <th className="rounded-l-xl px-3 py-3">Fee</th>
                  <th className="px-3 py-3">How often</th>
                  <th className="px-3 py-3 text-right">Each time</th>
                  <th className="rounded-r-xl px-3 py-3 text-right">For the year</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {shown.map((l) => (
                  <tr key={l.code}>
                    <td className="px-3 py-2.5 font-medium text-ink-900">
                      {l.component}
                      {l.optional && <span className="ml-2 rounded bg-sky-50 px-1.5 py-0.5 text-[10px] font-semibold text-sky-700">{CAT_LABEL[l.category ?? ""] ?? "Optional"}</span>}
                      {l.tax > 0 && <span className="block text-xs text-slate-400">includes {money(l.tax)} tax</span>}
                    </td>
                    <td className="px-3 py-2.5 text-slate-600">
                      {l.frequency_label}
                      {l.frequency !== "CUSTOM" && l.times > 1 && ` (${l.times} times)`}
                      {l.installments.length > 0 && <span className="block text-xs text-slate-400">{l.installments.map((i) => `${i.label}: ${money(i.amount)}`).join(", ")}</span>}
                    </td>
                    <td className="px-3 py-2.5 text-right tabular-nums">{l.per_occurrence === null ? "—" : money(l.per_occurrence)}</td>
                    <td className="px-3 py-2.5 text-right font-semibold tabular-nums">{money(l.annual + l.tax)}</td>
                  </tr>
                ))}
                {e.admission_fee > 0 && (
                  <tr>
                    <td className="px-3 py-2.5 font-medium text-ink-900">Admission fee</td>
                    <td className="px-3 py-2.5 text-slate-600">Once, on admission</td>
                    <td className="px-3 py-2.5 text-right tabular-nums">{money(e.admission_fee)}</td>
                    <td className="px-3 py-2.5 text-right font-semibold tabular-nums">{money(e.admission_fee)}</td>
                  </tr>
                )}
              </tbody>
              <tfoot>
                <tr className="border-t-2 border-slate-200 text-base font-bold text-ink-900">
                  <td colSpan={3} className="px-3 py-3 text-right">First year</td>
                  <td className="px-3 py-3 text-right tabular-nums">{money(e.first_year_total)}</td>
                </tr>
                {e.monthly_total > 0 && (
                  <tr className="text-sm text-slate-600">
                    <td colSpan={3} className="px-3 py-1 text-right">Of which, paid monthly</td>
                    <td className="px-3 py-1 text-right tabular-nums">{money(e.monthly_total)} a month</td>
                  </tr>
                )}
              </tfoot>
            </table>
          </div>
          {(e.before_admission.length > 0 || e.seat_confirmation > 0) && (
            <div className="mt-5 rounded-xl bg-slate-50 px-4 py-3 text-sm text-slate-700">
              <p className="font-semibold text-ink-900">Before admission</p>
              <ul className="mt-1 space-y-0.5">
                {e.before_admission.map((b) => (
                  <li key={b.label}>
                    {b.label}: {money(b.amount)}
                  </li>
                ))}
                {e.seat_confirmation > 0 && <li>Seat confirmation: {money(e.seat_confirmation)}, taken off the admission fee</li>}
              </ul>
              {beforeTotal > 0 && <p className="mt-1 text-xs text-slate-500">Paid when the form is bought and on registration; not part of the first-year total.</p>}
            </div>
          )}
          <p className="mt-4 flex gap-2 text-xs text-slate-500">
            <Info className="mt-0.5 h-3.5 w-3.5 shrink-0" />
            An estimate from the fees set for this session. Concessions, scholarships and sibling discounts, where they apply, reduce it; late fees are not included.
          </p>
        </Panel>
      ) : null}
    </div>
  );
}
