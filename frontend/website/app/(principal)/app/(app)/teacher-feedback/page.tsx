"use client";

/**
 * Online Teacher Feedback.
 *
 * Parents and students rate a teacher; the school reads it here and marks each
 * item reviewed or dismissed. Nothing backed this before — model, migration and
 * endpoints were added alongside this page.
 *
 * Two deliberate choices, because this is feedback about named people:
 *  - Teachers are ranked weakest-average first. A list sorted by date buries the
 *    one signal worth acting on.
 *  - The submitter is never shown. Staff see the role (parent/student) so they
 *    can weigh the comment, but naming the author would discourage honesty and
 *    invite retaliation.
 */

import { useMemo, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api, apiFetch, fetchAllPages, type Page, type StaffRecord, type TeacherFeedback } from "@skolar/api";
import { Check, Star, TrendingDown, X } from "lucide-react";
import { FilterBar, FilterSearch, FilterSelect, Pager } from "@skolar/ui";
import { distinctOptions, useClampedOffset } from "@principal/lib/ops-filters";
import { Card, EmptyState, ErrorState, Spinner, StatCard, statGrid } from "@principal/components/ui";
import { PageTitle } from "@principal/components/shell/PageTitle";
import { Toast, useToast } from "@principal/components/actions";

const PER = 20;
const STATUS_OPTIONS = [
  { value: "new", label: "Awaiting review" },
  { value: "reviewed", label: "Reviewed" },
  { value: "dismissed", label: "Dismissed" },
];

const STATUS_STYLE: Record<string, string> = {
  new: "bg-amber-100 text-amber-700",
  reviewed: "bg-emerald-100 text-emerald-700",
  dismissed: "bg-slate-100 text-ink-700",
};

/** Rating shown as stars — faster to scan than a number in a list. */
function Stars({ n }: { n: number }) {
  return (
    <span className="inline-flex items-center gap-0.5" aria-label={`${n} out of 5`}>
      {[1, 2, 3, 4, 5].map((i) => (
        <Star
          key={i}
          className={`h-3.5 w-3.5 ${i <= n ? "fill-amber-400 text-amber-400" : "text-slate-200"}`}
        />
      ))}
    </span>
  );
}

export default function TeacherFeedbackPage() {
  const qc = useQueryClient();
  const [toast, showToast] = useToast();
  const [q, setQ] = useState("");
  const [status, setStatus] = useState("");
  // Department -> Teacher: a teacher list narrowed to the department picked.
  const [dept, setDeptRaw] = useState("");
  const [teacher, setTeacher] = useState("");
  const setDept = (v: string) => { setDeptRaw(v); setTeacher(""); };

  // Every page: the list read only the first hundred responses.
  const feedback = useQuery({
    queryKey: ["teacher-feedback", "all"],
    queryFn: () => fetchAllPages<TeacherFeedback>((l, o) => apiFetch<Page<TeacherFeedback>>(`/api/comm/teacher-feedback?limit=${l}&offset=${o}`)),
  });
  const summary = useQuery({ queryKey: ["teacher-feedback-summary"], queryFn: () => api.teacherFeedbackSummary() });
  // Feedback carries only teacher_id, so pair it with the roster for names.
  const staff = useQuery({ queryKey: ["staff-for-feedback"], queryFn: () => api.staff() });

  const nameOf = useMemo(() => {
    const m = new Map<string, string>();
    for (const s of (staff.data?.items ?? []) as StaffRecord[]) {
      m.set(s.id, [s.first_name, s.last_name].filter(Boolean).join(" "));
    }
    return m;
  }, [staff.data]);

  const deptOf = useMemo(() => {
    const m = new Map<string, string>();
    for (const s of (staff.data?.items ?? []) as StaffRecord[]) {
      const d = (s.profile as Record<string, unknown> | undefined)?.department;
      m.set(s.id, typeof d === "string" ? d.trim() : "");
    }
    return m;
  }, [staff.data]);
  const all = useMemo(() => feedback.data?.items ?? [], [feedback.data]);
  const passes = (f: TeacherFeedback, skip?: "dept" | "teacher") => {
    const needle = q.trim().toLowerCase();
    if (status && f.status !== status) return false;
    if (skip !== "dept" && dept && (deptOf.get(f.teacher_id) || "No department") !== dept) return false;
    if (skip !== "teacher" && skip !== "dept" && teacher && f.teacher_id !== teacher) return false;
    if (!needle) return true;
    return (nameOf.get(f.teacher_id) ?? "").toLowerCase().includes(needle)
      || (f.comment ?? "").toLowerCase().includes(needle);
  };
  const rows = all.filter((f) => passes(f));
  // Departments among the teachers with feedback; teachers only from the department picked.
  const deptOptions = distinctOptions(all.filter((f) => passes(f, "dept")), (f) => deptOf.get(f.teacher_id) || "No department", { keep: dept });
  const teacherOptions = distinctOptions(all.filter((f) => passes(f, "teacher")), (f) => f.teacher_id, {
    keep: teacher,
    label: (id) => nameOf.get(id) ?? "Teacher",
    order: (a, b) => (nameOf.get(a) ?? "").localeCompare(nameOf.get(b) ?? ""),
  });
  const activeFilters = [q, status, dept, teacher].filter(Boolean).length;
  const clearFilters = () => { setQ(""); setStatus(""); setDept(""); };
  const [offset, setOffset] = useClampedOffset(rows.length, PER, [q, status, dept, teacher].join("|"));
  const pageRows = rows.slice(offset, offset + PER);

  const review = useMutation({
    mutationFn: ({ id, next }: { id: string; next: "reviewed" | "dismissed" }) =>
      api.reviewTeacherFeedback(id, next),
    onSuccess: (_r, v) => {
      qc.invalidateQueries({ queryKey: ["teacher-feedback"] });
      qc.invalidateQueries({ queryKey: ["teacher-feedback-summary"] });
      showToast(v.next === "reviewed" ? "Marked reviewed" : "Dismissed");
    },
    onError: (e: unknown) => showToast(e instanceof Error ? e.message : "Could not update"),
  });

  const s = summary.data;

  return (
    <div className="space-y-6">
      <PageTitle>{"Teacher Feedback"}</PageTitle>

      <div className={statGrid}>
        {[
          { label: "Total received", value: s?.total ?? 0 },
          { label: "Awaiting review", value: s?.new_count ?? 0 },
          { label: "Reviewed", value: s?.reviewed_count ?? 0 },
          { label: "Average rating", value: s ? s.average_rating.toFixed(2) : "—" },
        ].map((k) => <StatCard key={k.label} label={k.label} value={k.value} />)}
      </div>

      {/* Weakest-rated first: that is the reason to open this page. */}
      {s && s.by_teacher.length > 0 && (
        <Card className="p-4 sm:p-5">
          <div className="mb-4 flex items-center gap-2 text-sm font-medium text-slate-700">
            <TrendingDown className="h-4 w-4 text-brand-600" /> Average rating by teacher
            <span className="text-xs font-normal text-slate-400">lowest first</span>
          </div>
          <div className="space-y-3">
            {s.by_teacher.map((t) => (
              <div key={t.teacher_id} className="flex flex-wrap items-center gap-3">
                <span className="min-w-[9rem] font-medium text-ink-800">
                  {nameOf.get(t.teacher_id) ?? "Teacher"}
                </span>
                <div className="h-1.5 w-32 overflow-hidden rounded-full bg-slate-100">
                  <span
                    className={`block h-full rounded-full ${t.average < 3 ? "bg-red-500" : t.average < 4 ? "bg-amber-500" : "bg-emerald-500"}`}
                    style={{ width: `${(t.average / 5) * 100}%` }}
                  />
                </div>
                <Stars n={Math.round(t.average)} />
                <span className="text-sm text-ink-700">{t.average.toFixed(2)}</span>
                <span className="text-xs text-slate-400">({t.count} response{t.count === 1 ? "" : "s"})</span>
              </div>
            ))}
          </div>
        </Card>
      )}

      <Card className="p-4 sm:p-5">
        <div className="mb-4">
          <FilterBar active={activeFilters} onClear={clearFilters}>
            <FilterSearch value={q} onChange={setQ} placeholder="Search by teacher or comment" />
            <FilterSelect label="Department" value={dept} onChange={setDept} options={deptOptions} allLabel="All departments" loading={staff.isLoading} />
            <FilterSelect label="Teacher" value={teacher} onChange={setTeacher} options={teacherOptions} allLabel="All teachers" dependsOn={{ label: "Department", value: dept }} />
            <FilterSelect label="Status" value={status} onChange={setStatus} options={STATUS_OPTIONS} allLabel="All statuses" />
          </FilterBar>
        </div>

        {feedback.isLoading ? (
          <Spinner />
        ) : feedback.isError ? (
          <ErrorState message={feedback.error instanceof Error ? feedback.error.message : "Could not load feedback"} />
        ) : rows.length === 0 ? (
          <EmptyState
            title={(feedback.data?.items?.length ?? 0) === 0 ? "No feedback yet" : "Nothing matches that filter"}
            hint={(feedback.data?.items?.length ?? 0) === 0
              ? "Responses appear here as parents and students submit them."
              : "Try clearing the search or status filter."}
          />
        ) : (
          <div className="space-y-3">
            {pageRows.map((f) => {
              const busy = review.isPending && review.variables?.id === f.id;
              return (
                <div key={f.id} className="flex flex-col gap-3 rounded-xl border border-slate-100 p-4 sm:flex-row sm:items-start sm:justify-between">
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-medium text-ink-900">{nameOf.get(f.teacher_id) ?? "Teacher"}</span>
                      <Stars n={f.rating} />
                      <span className={`inline-flex rounded-full px-2.5 py-1 text-xs font-medium ${STATUS_STYLE[f.status] ?? "bg-slate-100 text-ink-700"}`}>
                        {f.status === "new" ? "Awaiting review" : f.status}
                      </span>
                    </div>
                    <div className="mt-1 text-xs uppercase tracking-wide text-slate-400">
                      {f.category} · from a {f.submitter_role}
                    </div>
                    {f.comment && <p className="mt-2 text-sm text-ink-700">{f.comment}</p>}
                  </div>

                  {f.status === "new" && (
                    <div className="flex shrink-0 gap-2">
                      <button
                        disabled={busy}
                        onClick={() => review.mutate({ id: f.id, next: "reviewed" })}
                        className="inline-flex items-center gap-1.5 rounded-lg border border-emerald-200 px-3 py-1.5 text-xs font-semibold text-emerald-700 hover:bg-emerald-50 disabled:opacity-50"
                      >
                        <Check className="h-3.5 w-3.5" /> Reviewed
                      </button>
                      <button
                        disabled={busy}
                        onClick={() => review.mutate({ id: f.id, next: "dismissed" })}
                        className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 px-3 py-1.5 text-xs font-semibold text-ink-700 hover:border-slate-300 disabled:opacity-50"
                      >
                        <X className="h-3.5 w-3.5" /> Dismiss
                      </button>
                    </div>
                  )}
                </div>
              );
            })}
            <Pager offset={offset} limit={PER} total={rows.length} onOffset={setOffset} />
          </div>
        )}
      </Card>

      <Toast message={toast} />
    </div>
  );
}
