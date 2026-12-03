"use client";

import { useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import {
  AlertTriangle, CalendarX, GraduationCap, IndianRupee, RefreshCw,
} from "lucide-react";
import { api } from "@skolar/api";
import { FilterBar, FilterSearch, FilterSelect } from "@skolar/ui";
import { compareClasses } from "@principal/lib/class-order";
import { Card, PageHeader, Spinner, ErrorState, EmptyState, StatCard, StatsBar } from "@principal/components/ui";

const inr = (n: string | number | null | undefined) => "₹" + Math.round(Number(n ?? 0)).toLocaleString("en-IN");
const initials = (name: string) => name.split(" ").filter(Boolean).map((w) => w[0]).slice(0, 2).join("").toUpperCase() || "?";

const RISK: Record<string, { label: string; pill: string; dot: string }> = {
  high: { label: "High risk", pill: "bg-rose-50 text-rose-700 ring-rose-200", dot: "bg-rose-500" },
  watch: { label: "Watch", pill: "bg-amber-50 text-amber-700 ring-amber-200", dot: "bg-amber-500" },
  ok: { label: "OK", pill: "bg-emerald-50 text-emerald-700 ring-emerald-200", dot: "bg-emerald-500" },
};
const flagIcon = (f: string) => {
  const l = f.toLowerCase();
  if (l.includes("attend")) return <CalendarX className="h-3 w-3" />;
  if (l.includes("fee")) return <IndianRupee className="h-3 w-3" />;
  // "Failing average (<40%)" is the grades flag the API actually sends; it
  // matched none of these words and fell through to the generic triangle.
  if (l.includes("score") || l.includes("grade") || l.includes("exam") || l.includes("homework") || l.includes("average") || l.includes("failing") || l.includes("avg")) return <GraduationCap className="h-3 w-3" />;
  return <AlertTriangle className="h-3 w-3" />;
};

/** Which of the three signals a flag is about, for the Reason filter. */
const reasonOf = (f: string): "attendance" | "grades" | "fees" | "other" => {
  const l = f.toLowerCase();
  if (l.includes("attend")) return "attendance";
  if (l.includes("fee")) return "fees";
  if (/score|grade|exam|homework|average|failing|avg/.test(l)) return "grades";
  return "other";
};

export default function EarlyWarningPage() {
  const q = useQuery({ queryKey: ["early-warning"], queryFn: () => api.earlyWarningLive(150) });
  const data = q.data;
  const all = useMemo(() => data?.at_risk ?? [], [data]);

  // Filters on the list (sheet round 9, BUG-55): who, how risky, which class, and why.
  const classesQ = useQuery({ queryKey: ["classes"], queryFn: () => api.classes() });
  const sectionsQ = useQuery({ queryKey: ["sections"], queryFn: () => api.sections() });
  const [search, setSearch] = useState("");
  const [risk, setRisk] = useState("");
  const [section, setSection] = useState("");
  const [reason, setReason] = useState("");
  const sectionOptions = useMemo(() => {
    const classes = new Map((classesQ.data?.items ?? []).map((c) => [c.id, c]));
    const present = new Set(all.map((s) => s.identity.section_id).filter(Boolean));
    return (sectionsQ.data?.items ?? [])
      .filter((sec) => present.has(sec.id))
      .map((sec) => ({ sec, cls: classes.get(sec.class_id) }))
      .sort((a, b) => (a.cls && b.cls ? compareClasses(a.cls, b.cls) : 0) || a.sec.name.localeCompare(b.sec.name))
      .map(({ sec, cls }) => ({ value: sec.id, label: cls ? `${cls.name} - ${sec.name}` : sec.name }));
  }, [all, classesQ.data, sectionsQ.data]);
  const rows = useMemo(() => {
    const needle = search.trim().toLowerCase();
    return all.filter((s) =>
      (!needle || s.identity.name.toLowerCase().includes(needle) || (s.identity.admission_no ?? "").toLowerCase().includes(needle))
      && (!risk || s.risk === risk)
      && (!section || s.identity.section_id === section)
      && (!reason || s.flags.some((f) => reasonOf(f) === reason)));
  }, [all, search, risk, section, reason]);
  const activeFilters = [search.trim(), risk, section, reason].filter(Boolean).length;
  const clearFilters = () => { setSearch(""); setRisk(""); setSection(""); setReason(""); };

  if (q.isLoading) return <Spinner />;
  if (q.isError) return <ErrorState message="Could not load the early-warning list." />;

  const high = data?.counts.high ?? 0;
  const watch = data?.counts.watch ?? 0;
  const scanned = data?.scanned ?? all.length;
  const rosterTotal = data?.roster_total ?? scanned;

  const kpis = [
    { label: "High risk", value: high },
    { label: "Watch", value: watch },
    { label: "Flagged", value: all.length },
    { label: "Students scanned", value: `${scanned}/${rosterTotal}` },
  ];

  return (
    <>
      <PageHeader title="At-Risk Students" />
      <StatsBar
        actions={
          <button onClick={() => q.refetch()} disabled={q.isFetching} className="inline-flex h-11 items-center gap-2 rounded-xl border border-slate-200 bg-white px-4 text-sm font-semibold text-slate-700 transition hover:bg-slate-50 disabled:opacity-60">
            <RefreshCw className={`h-4 w-4 ${q.isFetching ? "animate-spin" : ""}`} /> Refresh
          </button>
        }
      >
        {kpis.map((k) => (
          <StatCard key={k.label} label={k.label} value={k.value} />
        ))}
      </StatsBar>

      {data?.capped && (
        <p className="mt-4 rounded-xl bg-amber-50 px-4 py-2.5 text-xs text-amber-700">
          Coverage bound: scanned {scanned} of {rosterTotal} students to keep this fast. Raise the limit to scan everyone.
        </p>
      )}

      <Card className="mt-6 p-0">
        <h2 className="border-b border-slate-100 px-5 py-4 font-semibold text-ink-900">
          At-risk students <span className="font-normal text-slate-400">· highest risk first{activeFilters ? ` · ${rows.length} of ${all.length}` : ""}</span>
        </h2>
        {all.length > 0 && (
          <div className="border-b border-slate-100 px-5 py-4">
            <FilterBar active={activeFilters} onClear={clearFilters}>
              <FilterSearch value={search} onChange={setSearch} placeholder="Student name or admission no." />
              <FilterSelect label="Risk" value={risk} onChange={setRisk} options={[{ value: "high", label: "High risk" }, { value: "watch", label: "Watch" }]} />
              <FilterSelect label="Class" value={section} onChange={setSection} options={sectionOptions} loading={classesQ.isLoading || sectionsQ.isLoading} />
              <FilterSelect label="Reason" value={reason} onChange={setReason} options={[{ value: "attendance", label: "Attendance" }, { value: "grades", label: "Grades" }, { value: "fees", label: "Fees due" }]} />
            </FilterBar>
          </div>
        )}
        {all.length === 0 ? (
          <EmptyState title="No students at risk" hint="Every scanned student is on track for attendance, grades and fees." />
        ) : rows.length === 0 ? (
          <EmptyState title="No students match these filters" hint="Clear a filter to see more of the list." />
        ) : (
          // Scrolls inside the card, header kept in view, so a long list does not stretch the page (sheet round 9, BUG-55).
          <div data-testid="ew-scroll" className="max-h-[70vh] overflow-auto">
            <table className="w-full min-w-[760px] text-sm">
              <thead className="sticky top-0 z-10 bg-white">
                <tr className="text-left text-xs uppercase tracking-wide text-slate-400">
                  <th className="px-5 py-3 font-semibold">Student</th>
                  <th className="px-3 py-3 font-semibold">Risk</th>
                  <th className="px-3 py-3 font-semibold">Attendance</th>
                  <th className="px-3 py-3 font-semibold">Avg score</th>
                  <th className="px-3 py-3 font-semibold">Fees due</th>
                  <th className="px-5 py-3 font-semibold">Why flagged</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {rows.map((s) => {
                  const r = RISK[s.risk] ?? RISK.ok!;
                  const att = s.attendance.percent;
                  const avg = s.academics.avg_score;
                  const due = Number(s.finance.outstanding ?? 0);
                  return (
                    <tr key={s.student_id} className="hover:bg-slate-50/50">
                      <td className="px-5 py-3">
                        <div className="flex items-center gap-2.5">
                          <span className="grid h-9 w-9 shrink-0 place-items-center rounded-full bg-slate-100 text-[11px] font-bold text-ink-700">{initials(s.identity.name)}</span>
                          <div className="min-w-0">
                            <p className="truncate font-semibold text-ink-800">{s.identity.name}</p>
                            <p className="text-xs text-slate-400">{s.identity.admission_no ?? "—"}</p>
                          </div>
                        </div>
                      </td>
                      <td className="px-3 py-3">
                        <span className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-xs font-semibold ring-1 ${r.pill}`}>
                          <span className={`h-1.5 w-1.5 rounded-full ${r.dot}`} /> {r.label}
                        </span>
                      </td>
                      <td className={`px-3 py-3 font-medium ${att != null && att < 75 ? "text-rose-600" : "text-slate-700"}`}>{att != null ? `${Math.round(att)}%` : "—"}</td>
                      <td className={`px-3 py-3 font-medium ${avg != null && avg < 40 ? "text-rose-600" : "text-slate-700"}`}>{avg != null ? `${Math.round(avg)}%` : "—"}</td>
                      <td className={`px-3 py-3 font-medium ${due > 0 ? "text-rose-600" : "text-slate-500"}`}>{due > 0 ? inr(due) : "—"}</td>
                      <td className="px-5 py-3">
                        <div className="flex flex-wrap gap-1.5">
                          {s.flags.map((f) => (
                            <span key={f} className="inline-flex items-center gap-1 rounded-md bg-slate-100 px-2 py-0.5 text-xs font-medium text-ink-700">{flagIcon(f)} {f}</span>
                          ))}
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </Card>
    </>
  );
}
