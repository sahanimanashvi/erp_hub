"use client";

import Link from "@super-admin/link";
import { useMemo } from "react";
import { useQuery } from "@tanstack/react-query";
import { cp } from "@skolar/api";
import { Blocks, Layers, ShieldCheck } from "lucide-react";
import { Card, ErrorState, PageHeader, Spinner } from "@super-admin/components/ui";
import { errorText } from "@super-admin/components/cp-kit";

/**
 * Modules — the ERP modules a plan can include, and which plans include each.
 *
 * The catalog is the backend's (skolar_common.modules): each plan picks its
 * modules under Subscriptions → Plans, the choice is pushed to every school
 * on the plan, the school's server refuses calls to a module left out, and
 * the portals hide its pages. The core ERP is in every plan and not listed.
 */
const TONE: Record<string, string> = {
  "Front office": "bg-violet-50 text-violet-700",
  Learning: "bg-emerald-50 text-emerald-700",
  Finance: "bg-amber-50 text-amber-700",
  Operations: "bg-sky-50 text-sky-700",
  Engagement: "bg-rose-50 text-rose-700",
  Insight: "bg-brand-50 text-brand-700",
  Compliance: "bg-slate-100 text-slate-700",
};

export default function ModulesPage() {
  const modulesQ = useQuery({ queryKey: ["cp-modules"], queryFn: cp.modules });
  const plansQ = useQuery({ queryKey: ["cp-plans"], queryFn: cp.plans });
  const plans = plansQ.data ?? [];

  const plansFor = useMemo(() => {
    const m = new Map<string, string[]>();
    for (const mod of modulesQ.data ?? []) {
      m.set(mod.key, plans.filter((p) => p.modules === null || p.modules.includes(mod.key)).map((p) => p.name));
    }
    return m;
  }, [modulesQ.data, plans]);

  if (modulesQ.isLoading || plansQ.isLoading) return <Spinner />;
  if (modulesQ.isError) return <ErrorState message={errorText(modulesQ.error, "Couldn't load the module list.")} />;
  if (plansQ.isError) return <ErrorState message={errorText(plansQ.error, "Couldn't load plans.")} />;
  const modules = modulesQ.data ?? [];

  return (
    <>
      <PageHeader title="Modules" subtitle="The ERP modules a plan can include, and which plans include each." />

      <div className="grid gap-3 sm:grid-cols-3">
        {[
          { label: "Optional modules", value: String(modules.length), icon: <Blocks className="h-5 w-5" />, tile: "bg-brand-50 text-brand-600" },
          { label: "Plans", value: String(plans.length), icon: <Layers className="h-5 w-5" />, tile: "bg-emerald-50 text-emerald-600" },
          { label: "Plans with every module", value: String(plans.filter((p) => p.modules === null).length), icon: <ShieldCheck className="h-5 w-5" />, tile: "bg-amber-50 text-amber-600" },
        ].map((k) => (
          <Card key={k.label} className="flex items-center gap-3">
            <span className={`grid h-11 w-11 shrink-0 place-items-center rounded-2xl ${k.tile}`}>{k.icon}</span>
            <div>
              <p className="text-2xl font-bold text-ink-900">{k.value}</p>
              <p className="text-sm text-slate-500">{k.label}</p>
            </div>
          </Card>
        ))}
      </div>

      <Card className="mt-6">
        <div className="flex items-start gap-4">
          <span className="grid h-12 w-12 shrink-0 place-items-center rounded-2xl bg-brand-50 text-brand-600">
            <Layers className="h-6 w-6" />
          </span>
          <div>
            <h2 className="font-bold text-ink-900">Modules are chosen per plan</h2>
            <p className="mt-1 max-w-3xl text-sm text-slate-600">
              Edit a plan under Subscriptions → Plans to pick its modules. Every school on the plan gets the change: its
              portals hide the pages of a module left out, and its server refuses that module&apos;s requests. The core ERP
              (students, staff, classes, attendance, timetable, leave, announcements, settings) is in every plan.
            </p>
            <p className="mt-3 max-w-3xl text-sm text-slate-600">
              Inside a school, the principal still decides which staff see which module, under{" "}
              <span className="font-semibold">Staff → Employee Designation</span>.
            </p>
            <Link
              href="/subscriptions"
              className="mt-4 inline-flex h-10 items-center gap-2 rounded-xl bg-slate-50 px-4 text-sm font-semibold text-brand-700 ring-1 ring-slate-100 transition hover:bg-brand-50"
            >
              <Layers className="h-4 w-4" /> Open Subscriptions
            </Link>
          </div>
        </div>
      </Card>

      <Card className="mt-6 p-0">
        <h2 className="border-b border-slate-100 px-5 py-3.5 font-bold text-ink-900">Optional modules</h2>
        <div className="grid gap-px bg-slate-100 sm:grid-cols-2 lg:grid-cols-3">
          {modules.map((m) => {
            const inPlans = plansFor.get(m.key) ?? [];
            return (
              <div key={m.key} className="bg-white p-4">
                <div className="flex items-center justify-between gap-2">
                  <h3 className="truncate font-semibold text-ink-900">{m.label}</h3>
                  <span className={`shrink-0 rounded-full px-2.5 py-0.5 text-xs font-semibold ${TONE[m.category] ?? "bg-slate-100 text-slate-600"}`}>
                    {m.category}
                  </span>
                </div>
                <p className="mt-1 text-sm text-slate-500">{m.description}</p>
                <p className={`mt-2 text-xs ${inPlans.length ? "text-slate-500" : "text-amber-700"}`}>
                  {inPlans.length ? `In: ${inPlans.join(", ")}` : "In no plan"}
                </p>
              </div>
            );
          })}
        </div>
      </Card>
    </>
  );
}
