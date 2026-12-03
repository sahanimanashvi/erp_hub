"use client";

import Link from "@principal/link";
import { useQuery } from "@tanstack/react-query";
import { api } from "@skolar/api";
import { ArrowRight, CalendarRange } from "lucide-react";
import { Failed, Heading, Loading, Panel } from "@principal/lib/ledger-ui";
import { statGrid } from "@principal/components/ui";

/** College overview: the structure at a glance, and the next thing to set up. */
export default function CollegeOverviewPage() {
  const q = useQuery({ queryKey: ["college", "overview"], queryFn: api.collegeOverview });
  const batches = useQuery({ queryKey: ["college", "batches"], queryFn: () => api.collegeBatches() });
  const o = q.data;
  const steps = o ? [
    { done: o.departments > 0, label: "Add the teaching departments", href: "/college/departments" },
    { done: o.programmes > 0, label: "Add the programmes you teach (and their branches)", href: "/college/programmes" },
    { done: o.batches > 0, label: "Open a batch for each programme's intake", href: "/college/batches" },
    { done: o.students > 0 && o.unassigned === 0, label: o.unassigned ? `Put ${o.unassigned} students in their batches` : "Put students in their batches", href: "/college/batches" },
  ] : [];
  return (
    <div className="w-full space-y-5">
      <Heading title="College" />
      {q.isLoading ? <Loading /> : q.isError ? <Failed error={q.error} /> : o && (
        <>
          <div className={statGrid}>
            {[
              ["Departments", o.departments, "/college/departments"],
              ["Programmes", o.programmes, "/college/programmes"],
              ["Batches running", o.batches, "/college/batches"],
              ["Students in batches", o.students, "/college/batches"],
            ].map(([k, v, href]) => (
              <Link key={k as string} href={href as string} className="min-w-0 rounded-xl border border-brand-100 bg-brand-50 px-4 py-3 text-left hover:border-brand-300">
                <p className="truncate text-xl font-bold leading-tight text-ink-900">{v as number}</p>
                <p className="mt-0.5 truncate text-xs text-slate-500">{k as string}</p>
              </Link>
            ))}
          </div>
          {steps.some((s) => !s.done) && (
            <Panel title="Setting up">
              <ol className="space-y-2">
                {steps.map((s, i) => (
                  <li key={s.label} className="flex items-center justify-between gap-3 text-sm">
                    <span className={s.done ? "text-slate-400 line-through" : "text-ink-800"}>{i + 1}. {s.label}</span>
                    {!s.done && <Link href={s.href} className="inline-flex items-center gap-1 text-xs font-semibold text-brand-700 hover:underline">Open <ArrowRight className="h-3.5 w-3.5" /></Link>}
                  </li>
                ))}
              </ol>
            </Panel>
          )}
          <Panel title="Batches running">
            {(batches.data ?? []).length === 0 ? <p className="text-sm text-slate-500">None yet.</p> : (
              <ul className="divide-y divide-slate-50">
                {(batches.data ?? []).map((b) => (
                  <li key={b.id} className="flex flex-wrap items-center justify-between gap-3 py-2.5 text-sm">
                    <Link href={`/college/batches/${b.id}`} className="font-medium text-ink-900 hover:text-brand-700 hover:underline">{b.name}</Link>
                    <span className="flex items-center gap-3 text-xs text-slate-500">
                      <span className="inline-flex items-center gap-1"><CalendarRange className="h-3.5 w-3.5" /> Semester {b.current_semester} of {b.total_semesters}</span>
                      <span>{b.students} students</span>
                    </span>
                  </li>
                ))}
              </ul>
            )}
          </Panel>
        </>
      )}
    </div>
  );
}
