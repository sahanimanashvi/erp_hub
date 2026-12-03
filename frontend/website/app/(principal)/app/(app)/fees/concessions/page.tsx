"use client";

import Link from "@principal/link";
import { useEffect, useMemo, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Award, Check, Loader2, Search, Undo2, X } from "lucide-react";
import { api, type StudentConcession, type StudentRecord } from "@skolar/api";
import { Card, PageHeader } from "@principal/components/ui";
import { FilterBar, FilterSearch, FilterSelect, Pager } from "@skolar/ui";
import { ConfirmModal, Toast, useToast } from "@principal/components/actions";
import { distinctOptions, placementPasses, useClampedOffset, useStudentPlacement } from "@principal/lib/ops-filters";
import { compareClasses } from "@principal/lib/class-order";

const PER = 25;

/**
 * Student Concessions — award a concession to a student, and approve, reject or
 * withdraw awards.
 *
 * Concession types (scholarship, sibling, staff ward…) are defined on Fee
 * Structure & Concessions. The invoice generator applies only APPROVED awards,
 * and no screen used to create one, so a concession could never reach a bill.
 * A type marked "needs approval" lands here as pending; the others are approved
 * as they are awarded. An award reduces invoices generated after it is approved.
 */

const inp =
  "w-full rounded-xl border border-slate-200 px-3.5 py-2.5 text-sm text-ink-800 outline-none placeholder:text-slate-400 focus:border-brand-500 focus:ring-2 focus:ring-brand-100";

const STATUS_TONE: Record<StudentConcession["status"], string> = {
  pending: "bg-amber-50 text-amber-700",
  approved: "bg-emerald-50 text-emerald-700",
  rejected: "bg-rose-50 text-rose-700",
  withdrawn: "bg-slate-100 text-slate-600",
};

const errText = (e: unknown, fallback: string) =>
  (e as { error?: { message?: string } })?.error?.message ?? (e instanceof Error && e.message ? e.message : fallback);

const fullName = (s: StudentRecord) => `${s.first_name} ${s.last_name ?? ""}`.trim();

type Decision = { award: StudentConcession; status: "approved" | "rejected" | "withdrawn" };

export default function StudentConcessionsPage() {
  const qc = useQueryClient();
  const [toast, notify] = useToast();

  const yearsQ = useQuery({ queryKey: ["academic-years"], queryFn: () => api.academicYears() });
  const years = yearsQ.data?.items ?? [];
  const [yearId, setYearId] = useState("");
  useEffect(() => {
    if (!yearId && years.length) setYearId((years.find((y) => y.is_current) ?? years[0])!.id);
  }, [years, yearId]);
  const typesQ = useQuery({ queryKey: ["fee-concessions"], queryFn: () => api.feeConcessions() });
  const types = typesQ.data ?? [];

  // ---- Award
  const [q, setQ] = useState("");
  const [term, setTerm] = useState("");
  useEffect(() => { const t = setTimeout(() => setTerm(q.trim()), 300); return () => clearTimeout(t); }, [q]);
  const searchQ = useQuery({ queryKey: ["student-search", term], queryFn: () => api.searchStudents(term, 20), enabled: term.length >= 2 });
  const [student, setStudent] = useState<StudentRecord | null>(null);
  const [typeId, setTypeId] = useState("");
  const [reason, setReason] = useState("");
  const type = types.find((t) => t.id === typeId) ?? null;

  const award = useMutation({
    mutationFn: () => api.awardConcession(student!.id, { concession_id: typeId, academic_year_id: yearId || null, reason: reason.trim() || null }),
    onSuccess: (a) => {
      notify(a.status === "approved" ? `${a.concession_name} awarded to ${fullName(student!)} and approved` : `${a.concession_name} awarded to ${fullName(student!)} — waiting for approval`);
      setStudent(null); setQ(""); setTypeId(""); setReason("");
      qc.invalidateQueries({ queryKey: ["concession-awards"] });
    },
    onError: (e) => notify(errText(e, "Couldn't award the concession")),
  });

  // ---- Register
  const [statusFilter, setStatusFilter] = useState<"" | StudentConcession["status"]>("");
  const awardsQ = useQuery({
    queryKey: ["concession-awards", statusFilter, yearId],
    queryFn: () => api.concessionAwards({ status: statusFilter || undefined, academicYearId: yearId || undefined }),
    enabled: !!yearId,
  });
  const allAwards = useMemo(() => awardsQ.data ?? [], [awardsQ.data]);
  const pending = useMemo(() => allAwards.filter((a) => a.status === "pending").length, [allAwards]);

  // Register filters: concession type, Class -> Section of the session above
  // (where the student sits, by id), and a search.
  const [fType, setFType] = useState("");
  const [fClass, setFClassRaw] = useState("");
  const [fSection, setFSection] = useState("");
  const setFClass = (v: string) => { setFClassRaw(v); setFSection(""); };
  const [fq, setFq] = useState("");
  useEffect(() => { setFClassRaw(""); setFSection(""); }, [yearId]);
  const placement = useStudentPlacement();
  const classesQ = useQuery({ queryKey: ["classes", yearId || "all"], queryFn: () => api.classes(yearId || undefined), enabled: !!yearId });
  const sectionsQ = useQuery({ queryKey: ["sections", fClass], queryFn: () => api.sections(fClass), enabled: !!fClass });
  const passes = (a: StudentConcession, skipType = false) => {
    const t = fq.trim().toLowerCase();
    if (t && ![a.student_name, a.admission_no, a.reason].some((v) => (v ?? "").toLowerCase().includes(t))) return false;
    if (!skipType && fType && a.concession_id !== fType) return false;
    return placementPasses(placement.byId.get(a.student_id), fClass, fSection);
  };
  const awards = allAwards.filter((a) => passes(a));
  const typeOptions = distinctOptions(allAwards.filter((a) => passes(a, true)), (a) => a.concession_id, {
    keep: fType,
    label: (id) => types.find((t) => t.id === id)?.name ?? allAwards.find((a) => a.concession_id === id)?.concession_name ?? "Concession",
  });
  const classOptions = [...(classesQ.data?.items ?? [])].sort(compareClasses).map((c) => ({ value: c.id, label: c.name }));
  const sectionOptions = [...(sectionsQ.data?.items ?? [])].sort((a, b) => a.name.localeCompare(b.name)).map((s) => ({ value: s.id, label: s.name }));
  const activeFilters = [fq, fType, fClass, fSection, statusFilter].filter(Boolean).length;
  const clearFilters = () => { setFq(""); setFType(""); setFClass(""); setStatusFilter(""); };
  const [offset, setOffset] = useClampedOffset(awards.length, PER, [fq, fType, fClass, fSection, statusFilter, yearId].join("|"));

  const [decision, setDecision] = useState<Decision | null>(null);
  const [note, setNote] = useState("");
  const decide = useMutation({
    mutationFn: (d: Decision) => api.decideConcession(d.award.id, d.status, note.trim() || undefined),
    onSuccess: (a) => {
      setDecision(null); setNote("");
      notify(`${a.concession_name} for ${decision?.award.student_name ?? "the student"}: ${a.status}`);
      qc.invalidateQueries({ queryKey: ["concession-awards"] });
    },
    onError: (e) => { setDecision(null); notify(errText(e, "Couldn't record the decision")); },
  });

  function submitAward() {
    if (!student) return notify("Pick the student");
    if (!typeId) return notify("Pick the concession");
    award.mutate();
  }

  const valueOf = (id: string) => {
    const t = types.find((x) => x.id === id);
    if (!t) return "";
    return t.value_type === "percent" ? `${Number(t.value)}%${Number(t.max_amount) ? ` (up to ₹${Number(t.max_amount).toLocaleString("en-IN")})` : ""}` : `₹${Number(t.value).toLocaleString("en-IN")}`;
  };

  return (
    <>
      <PageHeader title="Student Concessions" />

      <div className="mb-6 flex flex-wrap items-end gap-4">
        <label className="block w-56 text-sm font-semibold text-slate-700">
          Session
          <select value={yearId} onChange={(e) => setYearId(e.target.value)} className={`${inp} mt-1.5`}>
            {years.map((y) => <option key={y.id} value={y.id}>{y.name}{y.is_current ? " (current)" : ""}</option>)}
          </select>
        </label>
        <p className="pb-3 text-sm text-slate-500">
          Concession types are set up in <Link href="/setup/fee-structure" className="font-semibold text-brand-700 hover:underline">Fee Structure &amp; Concessions</Link>.
        </p>
      </div>

      <Card className="mb-6">
        <h2 className="mb-4 flex items-center gap-2 font-semibold text-ink-900"><Award className="h-4 w-4 text-brand-600" /> Award a concession</h2>
        {!typesQ.isLoading && types.length === 0 ? (
          <p className="text-sm text-slate-500">No concession types are set up yet. Add one in Fee Structure &amp; Concessions first.</p>
        ) : (
          <div className="grid gap-4 lg:grid-cols-3">
            <div className="relative">
              <label className="mb-1.5 block text-sm font-semibold text-slate-700">Student</label>
              {student ? (
                <div className="flex items-center justify-between rounded-xl border border-brand-200 bg-brand-50/50 px-3.5 py-2.5 text-sm">
                  <span className="font-medium text-ink-800">{fullName(student)} <span className="text-slate-400">{student.admission_no}</span></span>
                  <button type="button" onClick={() => setStudent(null)} aria-label="Change student" className="text-slate-400 hover:text-ink-700"><X className="h-4 w-4" /></button>
                </div>
              ) : (
                <>
                  <div className="relative">
                    <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
                    <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Name or admission no." className={`${inp} pl-9`} />
                  </div>
                  {term.length >= 2 && (
                    <div className="absolute z-10 mt-1 max-h-64 w-full overflow-y-auto rounded-xl border border-slate-100 bg-white shadow-lg">
                      {searchQ.isLoading ? <p className="p-3 text-sm text-slate-400">Searching…</p>
                        : (searchQ.data?.items ?? []).length === 0 ? <p className="p-3 text-sm text-slate-400">No student matches.</p>
                        : (searchQ.data?.items ?? []).map((s) => (
                          <button key={s.id} type="button" onClick={() => { setStudent(s); setQ(""); }} className="block w-full px-3 py-2 text-left text-sm hover:bg-slate-50">
                            {fullName(s)} <span className="text-slate-400">{s.admission_no}</span>
                          </button>
                        ))}
                    </div>
                  )}
                </>
              )}
            </div>
            <div>
              <label className="mb-1.5 block text-sm font-semibold text-slate-700">Concession</label>
              <select value={typeId} onChange={(e) => setTypeId(e.target.value)} className={inp}>
                <option value="">{typesQ.isLoading ? "Loading…" : "Select…"}</option>
                {types.map((t) => <option key={t.id} value={t.id}>{t.name} · {valueOf(t.id)}</option>)}
              </select>
              {type && <p className="mt-1 text-xs text-slate-500">{type.needs_approval ? "Needs approval: it lands below as pending." : "Approved as it is awarded."}</p>}
            </div>
            <div>
              <label className="mb-1.5 block text-sm font-semibold text-slate-700">Reason</label>
              <input value={reason} onChange={(e) => setReason(e.target.value)} maxLength={500} placeholder="e.g. Sibling in Class 3" className={inp} />
            </div>
            <div className="lg:col-span-3 flex justify-end">
              <button type="button" onClick={submitAward} disabled={award.isPending} className="inline-flex h-11 items-center gap-2 rounded-xl bg-gradient-to-r from-accent-400 to-accent-500 px-6 text-sm font-semibold text-white transition hover:brightness-95 disabled:opacity-60">
                {award.isPending ? <Loader2 className="h-4 w-4 animate-spin" /> : <Award className="h-4 w-4" />} Award
              </button>
            </div>
          </div>
        )}
      </Card>

      <Card className="p-0">
        <div className="space-y-3 border-b border-slate-100 p-4">
          <h2 className="font-semibold text-ink-900">Awards <span className="text-sm font-normal text-slate-400">· {awards.length} of {allAwards.length}</span>{pending ? <span className="ml-2 rounded-full bg-amber-50 px-2 py-0.5 text-xs font-semibold text-amber-700">{pending} pending</span> : null}</h2>
          <FilterBar active={activeFilters} onClear={clearFilters}>
            <FilterSearch value={fq} onChange={setFq} placeholder="Student, admission no or reason" />
            <FilterSelect label="Concession type" value={fType} onChange={setFType} options={typeOptions} allLabel="All types" />
            <FilterSelect
              label="Status"
              value={statusFilter}
              onChange={(v) => setStatusFilter(v as typeof statusFilter)}
              allLabel="All"
              options={[{ value: "pending", label: "Pending" }, { value: "approved", label: "Approved" }, { value: "rejected", label: "Rejected" }, { value: "withdrawn", label: "Withdrawn" }]}
            />
            <FilterSelect label="Class" value={fClass} onChange={setFClass} options={classOptions} allLabel="All classes" loading={classesQ.isLoading || placement.loading} />
            <FilterSelect label="Section" value={fSection} onChange={setFSection} options={sectionOptions} allLabel="All sections" dependsOn={{ label: "Class", value: fClass }} loading={sectionsQ.isLoading} />
          </FilterBar>
        </div>
        {awardsQ.isLoading ? (
          <p className="flex items-center justify-center gap-2 py-12 text-slate-400"><Loader2 className="h-5 w-5 animate-spin" /> Loading…</p>
        ) : awardsQ.isError ? (
          <p className="py-12 text-center text-sm text-rose-600">{errText(awardsQ.error, "Couldn't load the awards.")}</p>
        ) : awards.length === 0 ? (
          <p className="py-12 text-center text-sm text-slate-500">{allAwards.length ? "No awards match your filters." : `No awards${statusFilter ? ` ${statusFilter}` : ""} for this session.`}</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[720px] text-sm">
              <thead>
                <tr className="border-b border-slate-100 text-left text-xs uppercase tracking-wide text-slate-400">
                  <th className="px-4 py-3 font-semibold">Student</th>
                  <th className="px-3 py-3 font-semibold">Concession</th>
                  <th className="px-3 py-3 font-semibold">Reason</th>
                  <th className="px-3 py-3 font-semibold">Status</th>
                  <th className="px-4 py-3 text-right font-semibold"><span className="sr-only">Actions</span></th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-50">
                {awards.slice(offset, offset + PER).map((a) => (
                  <tr key={a.id}>
                    <td className="px-4 py-2.5"><p className="font-medium text-ink-800">{a.student_name ?? "—"}</p><p className="text-xs text-slate-400">{a.admission_no}</p></td>
                    <td className="px-3 py-2.5 text-ink-700">{a.concession_name}<p className="text-xs text-slate-400">{valueOf(a.concession_id)}</p></td>
                    <td className="px-3 py-2.5 text-slate-600">{a.reason ?? "—"}</td>
                    <td className="px-3 py-2.5">
                      <span className={`rounded-full px-2 py-0.5 text-xs font-semibold capitalize ${STATUS_TONE[a.status]}`}>{a.status}</span>
                      {a.approved_on && <p className="mt-0.5 text-xs text-slate-400">{a.approved_on}</p>}
                    </td>
                    <td className="px-4 py-2.5 text-right">
                      <div className="inline-flex gap-1.5">
                        {a.status === "pending" && (
                          <>
                            <button type="button" onClick={() => setDecision({ award: a, status: "approved" })} className="inline-flex items-center gap-1 rounded-lg border border-emerald-200 px-2.5 py-1 text-xs font-semibold text-emerald-700 hover:bg-emerald-50"><Check className="h-3.5 w-3.5" /> Approve</button>
                            <button type="button" onClick={() => setDecision({ award: a, status: "rejected" })} className="inline-flex items-center gap-1 rounded-lg border border-rose-200 px-2.5 py-1 text-xs font-semibold text-rose-700 hover:bg-rose-50"><X className="h-3.5 w-3.5" /> Reject</button>
                          </>
                        )}
                        {(a.status === "pending" || a.status === "approved") && (
                          <button type="button" onClick={() => setDecision({ award: a, status: "withdrawn" })} className="inline-flex items-center gap-1 rounded-lg border border-slate-200 px-2.5 py-1 text-xs font-semibold text-slate-600 hover:bg-slate-50"><Undo2 className="h-3.5 w-3.5" /> Withdraw</button>
                        )}
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
            <Pager offset={offset} limit={PER} total={awards.length} onOffset={setOffset} />
          </div>
        )}
      </Card>

      {decision && (
        <ConfirmModal
          title={decision.status === "approved" ? "Approve concession?" : decision.status === "rejected" ? "Reject concession?" : "Withdraw concession?"}
          message={
            <div className="space-y-3">
              <p>
                {decision.award.concession_name} for {decision.award.student_name ?? "this student"}.{" "}
                {decision.status === "approved"
                  ? "It reduces their invoices generated from now on."
                  : decision.status === "withdrawn"
                    ? "Invoices generated from now on no longer carry it; invoices already raised are unchanged."
                    : "It will not reduce any bill."}
              </p>
              <label className="block text-sm font-semibold text-slate-700">
                Note (optional)
                <input value={note} onChange={(e) => setNote(e.target.value)} maxLength={500} className={`${inp} mt-1.5`} />
              </label>
            </div>
          }
          confirmLabel={decision.status === "approved" ? "Approve" : decision.status === "rejected" ? "Reject" : "Withdraw"}
          tone={decision.status === "approved" ? "brand" : "danger"}
          busy={decide.isPending}
          onClose={() => { setDecision(null); setNote(""); }}
          onConfirm={() => decide.mutate(decision)}
        />
      )}
      <Toast message={toast} />
    </>
  );
}
