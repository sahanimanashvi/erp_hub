"use client";

import { Suspense, useState } from "react";
import { BarChart3, Loader2, Trophy } from "lucide-react";
import { useSearchParams } from "@principal/navigation";
import { ExamPicker } from "@principal/components/ExamPicker";
import { MeritListView } from "@principal/components/MeritListView";
import { PerformanceView } from "@principal/components/PerformanceView";
import { Field, Heading, Panel } from "@principal/lib/ledger-ui";

/**
 * Exam Analysis: one exam picked once, seen two ways (Principal BUG-114).
 * Merit list ranks the class with subject toppers and awards; Performance shows
 * averages, spread, sections, subjects and who needs help. They were two pages
 * with the same exam picker; Performance Analysis's address opens its tab here.
 */
export default function ExamAnalysisPage() {
  // useSearchParams needs a Suspense boundary for the production build.
  return (
    <Suspense fallback={<p className="flex items-center justify-center gap-2 py-16 text-slate-400"><Loader2 className="h-5 w-5 animate-spin" /> Loading…</p>}>
      <ExamAnalysis />
    </Suspense>
  );
}

function ExamAnalysis() {
  const params = useSearchParams();
  const [tab, setTab] = useState<"merit" | "performance">(params?.get("tab") === "performance" ? "performance" : "merit");
  const [examId, setExamId] = useState("");
  const tabs = [
    { key: "merit" as const, label: "Merit list", icon: Trophy },
    { key: "performance" as const, label: "Performance", icon: BarChart3 },
  ];
  return (
    <div className="w-full space-y-5">
      <Heading title="Result Analysis" />
      <Panel>
        <div className="flex flex-wrap items-end justify-between gap-4 print:hidden">
          <div className="w-full max-w-xl">
            <Field label="Exam"><ExamPicker value={examId} onChange={(id) => setExamId(id)} onlyWithResults /></Field>
          </div>
          <div role="tablist" className="inline-flex rounded-xl border border-slate-200 bg-slate-50 p-1">
            {tabs.map((t) => (
              <button
                key={t.key}
                role="tab"
                aria-selected={tab === t.key}
                onClick={() => setTab(t.key)}
                className={`inline-flex items-center gap-1.5 rounded-lg px-4 py-2 text-sm font-semibold transition ${tab === t.key ? "bg-white text-brand-700 shadow-sm" : "text-slate-500 hover:text-slate-700"}`}
              >
                <t.icon className="h-4 w-4" /> {t.label}
              </button>
            ))}
          </div>
        </div>
      </Panel>
      {!examId ? (
        <p className="rounded-2xl border border-slate-100 bg-white p-8 text-center text-sm text-slate-400">Pick an exam with results to see its merit list and performance.</p>
      ) : tab === "merit" ? <MeritListView examId={examId} /> : <PerformanceView examId={examId} />}
    </div>
  );
}
