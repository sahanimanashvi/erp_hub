"use client";

import Link from "@principal/link";
import { Suspense, useEffect, useMemo, useState } from "react";
import { useSearchParams } from "@principal/navigation";
import { ReportCardRemarksPanel } from "@principal/components/ReportCardRemarks";
import { usePermissions } from "@principal/lib/permissions";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ChevronDown, Download, FileBadge, FileText, Loader2, Lock, Printer, Send, Trophy, Undo2 } from "lucide-react";
import { api } from "@skolar/api";
import { ReportCardView, PrintReportCardsModal } from "@skolar/ui";
import { ConfirmModal, Toast, useToast } from "@principal/components/actions";
import { PageTitle } from "@principal/components/shell/PageTitle";
import { useSchools } from "@principal/lib/schools";
import { EXAM_TYPES, TERMS, useSectionReportCards } from "@principal/lib/report-cards";
import { compareClasses } from "@principal/lib/class-order";

/**
 * Report Cards — one page for the whole step: pick a section and term, check
 * the cards, print a working copy, issue the numbered cards from the school's
 * template, and release them to students and parents.
 *
 * The cards are the server's (see lib/report-cards.ts). View Report Card and
 * Publish Report Card were this page's filter twice over, so both now open here.
 *
 * Report Card Remarks is a step here too, under the same filters (Principal
 * BUG-110), and the two releases read in order: 1. each exam's results
 * (Publish Exam Result), 2. remarks, 3. the report cards to families.
 */

const inp =
  "w-full rounded-xl border border-slate-200 px-3.5 py-2.5 text-sm text-ink-800 outline-none placeholder:text-slate-400 focus:border-brand-500 focus:ring-2 focus:ring-brand-100";

function Lbl({ children }: { children: React.ReactNode }) {
  return <label className="mb-1.5 block text-sm font-semibold text-slate-700">{children}</label>;
}
function Sel({ value, onChange, children, disabled }: { value: string; onChange: (v: string) => void; children: React.ReactNode; disabled?: boolean }) {
  return (
    <div className="relative">
      <select value={value} onChange={(e) => onChange(e.target.value)} disabled={disabled} className={`${inp} appearance-none pr-9 disabled:bg-slate-50 ${value ? "" : "text-slate-400"}`}>
        {children}
      </select>
      <ChevronDown className="pointer-events-none absolute right-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
    </div>
  );
}

const errText = (e: unknown, fallback: string) =>
  (e as { error?: { message?: string } })?.error?.message ?? (e instanceof Error && e.message ? e.message : fallback);

function fmt(d: string | null | undefined) {
  if (!d) return "";
  try { return new Date(d).toLocaleString("en-IN", { day: "2-digit", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit" }); } catch { return d; }
}

/** Print an HTML document in a hidden frame — no popup for a blocker to stop. */
function printHtml(html: string) {
  const frame = document.createElement("iframe");
  frame.setAttribute("aria-hidden", "true");
  frame.style.cssText = "position:fixed;right:0;bottom:0;width:0;height:0;border:0";
  document.body.appendChild(frame);
  const doc = frame.contentWindow?.document;
  if (!doc) return;
  doc.open();
  doc.write(html);
  doc.close();
  setTimeout(() => {
    frame.contentWindow?.focus();
    frame.contentWindow?.print();
    setTimeout(() => frame.remove(), 1000);
  }, 400);
}

function downloadHtml(html: string, name: string) {
  const url = URL.createObjectURL(new Blob([html], { type: "text/html" }));
  const a = document.createElement("a");
  a.href = url;
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export default function ReportCardsPage() {
  // useSearchParams needs a Suspense boundary for the production build.
  return (
    <Suspense fallback={<p className="flex items-center justify-center gap-2 py-16 text-slate-400"><Loader2 className="h-5 w-5 animate-spin" /> Loading…</p>}>
      <ReportCards />
    </Suspense>
  );
}

function ReportCards() {
  const params = useSearchParams();
  const [step, setStep] = useState<"cards" | "remarks">(params?.get("step") === "remarks" ? "remarks" : "cards");
  const canEdit = usePermissions().can("exams.edit");
  const qc = useQueryClient();
  const [toast, notify] = useToast();
  const { active } = useSchools();
  const schoolName = active?.name ?? "School";

  const [yearId, setYearId] = useState("");
  const [classId, setClassId] = useState("");
  const [sectionId, setSectionId] = useState("");
  const [term, setTerm] = useState("Term 1");
  // "Include exams": "" is every kind of the term's released exams, which is how
  // this page behaved before the filter existed (EXM-104).
  const [examType, setExamType] = useState("");
  const [onlyStudent, setOnlyStudent] = useState("");
  const [printOpen, setPrintOpen] = useState(false);
  const [confirm, setConfirm] = useState<"publish" | "withdraw" | null>(null);
  const [issued, setIssued] = useState<{ html: string; label: string; reprinted: number } | null>(null);
  const [reissueOpen, setReissueOpen] = useState(false);
  const [reissueReason, setReissueReason] = useState("");

  const yearsQ = useQuery({ queryKey: ["academic-years"], queryFn: () => api.academicYears() });
  const classesQ = useQuery({ queryKey: ["classes"], queryFn: () => api.classes() });
  const sectionsQ = useQuery({ queryKey: ["sections"], queryFn: () => api.sections() });
  const years = useMemo(() => yearsQ.data?.items ?? [], [yearsQ.data]);
  // Start on the current session; class names repeat every session.
  useEffect(() => {
    if (!yearId && years.length) setYearId((years.find((y) => y.is_current) ?? years[0])!.id);
  }, [years, yearId]);
  const classes = useMemo(
    () => [...(classesQ.data?.items ?? [])]
      .filter((c) => !yearId || !c.academic_year_id || c.academic_year_id === yearId)
      .sort(compareClasses),
    [classesQ.data, yearId],
  );
  const sectionsForClass = useMemo(() => (sectionsQ.data?.items ?? []).filter((s) => s.class_id === classId).sort((a, b) => a.name.localeCompare(b.name)), [sectionsQ.data, classId]);

  const { data, students, cards, withResults, loading, error } = useSectionReportCards({
    schoolName, sectionId, term, onlyStudent, examTypes: examType ? [examType] : undefined,
  });
  const label = data ? `${data.class_label} · ${data.term}` : "";
  const published = !!data?.published_at;

  const issueMut = useMutation({
    mutationFn: (reissue?: { reason: string }) =>
      api.issueReportCards({
        section_id: sectionId,
        term,
        student_ids: onlyStudent ? [onlyStudent] : null,
        reissue: !!reissue,
        reason: reissue?.reason ?? null,
        // The verify page is this portal's own, so it lives under the portal's
        // path: /app/verify/<token>, not /verify/<token> at the origin's root
        // (the same mistake CERT-048 fixed for certificates). And the base has
        // to go with the *issue*: the card is rendered and kept byte-for-byte
        // the moment it is numbered, so a base that arrives later is too late.
        verify_base_url: typeof window !== "undefined" ? `${window.location.origin}/app/verify` : null,
      }),
    onSuccess: (res) => {
      const first = res.documents[0]?.document_no ?? "";
      const last = res.documents[res.documents.length - 1]?.document_no ?? "";
      const fresh = res.documents.length - res.reprinted;
      setIssued({ html: res.html, label: `${label}${onlyStudent ? ` · ${cards[0]?.card.student_name ?? ""}` : ""}`, reprinted: res.reprinted });
      setReissueOpen(false);
      setReissueReason("");
      notify(
        `${res.documents.length} report card${res.documents.length === 1 ? "" : "s"} · ${first}${res.documents.length > 1 ? ` – ${last}` : ""}` +
          (res.reprinted ? ` (${fresh} new, ${res.reprinted} already issued — stored copy)` : ""),
      );
    },
    onError: (e) => { setReissueOpen(false); notify(errText(e, "Couldn't issue the report cards")); },
  });

  const publishMut = useMutation({
    mutationFn: (on: boolean) => api.setReportCardPublication(sectionId, term, on),
    onSuccess: (_d, on) => {
      setConfirm(null);
      qc.invalidateQueries({ queryKey: ["section-report-cards", sectionId, term] });
      qc.invalidateQueries({ queryKey: ["report-card-publications", sectionId] });
      notify(on ? `Report cards released for ${label}. Students and parents can see them now.` : `Report cards withdrawn for ${label}.`);
    },
    onError: (e) => { setConfirm(null); notify(errText(e, "Couldn't change the release")); },
  });

  const ready = !!sectionId && !loading && !error && !!data;

  return (
    <div className="w-full space-y-6">
      <PageTitle>{"Report Cards"}</PageTitle>

      <section className="rounded-2xl border border-slate-100 bg-white p-5 shadow-sm sm:p-6">
        <h2 className="mb-4 border-b border-slate-100 pb-3 text-base font-bold text-ink-900">Select Class &amp; Term</h2>
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-6">
          <div>
            <Lbl>Session</Lbl>
            <Sel value={yearId} onChange={(v) => { setYearId(v); setClassId(""); setSectionId(""); setOnlyStudent(""); setIssued(null); }}>
              {years.map((y) => <option key={y.id} value={y.id} className="text-ink-800">{y.name}{y.is_current ? " (current)" : ""}</option>)}
            </Sel>
          </div>
          <div>
            <Lbl>Class</Lbl>
            <Sel value={classId} onChange={(v) => { setClassId(v); setSectionId(""); setOnlyStudent(""); setIssued(null); }}>
              <option value="">Select class…</option>
              {classes.map((c) => <option key={c.id} value={c.id} className="text-ink-800">{c.name}</option>)}
            </Sel>
          </div>
          <div>
            <Lbl>Section</Lbl>
            <Sel value={sectionId} onChange={(v) => { setSectionId(v); setOnlyStudent(""); setIssued(null); }} disabled={!classId}>
              <option value="">{classId ? "Select section…" : "Pick a class first"}</option>
              {sectionsForClass.map((s) => <option key={s.id} value={s.id} className="text-ink-800">{s.name}</option>)}
            </Sel>
          </div>
          <div>
            <Lbl>Term</Lbl>
            <Sel value={term} onChange={(v) => { setTerm(v); setIssued(null); }}>
              {TERMS.map((t) => <option key={t} value={t} className="text-ink-800">{t}</option>)}
            </Sel>
          </div>
          <div>
            <Lbl>Include exams</Lbl>
            <Sel value={examType} onChange={(v) => { setExamType(v); setIssued(null); }}>
              <option value="">All exam types</option>
              {EXAM_TYPES.map((t) => <option key={t.value} value={t.value} className="text-ink-800">{t.label}</option>)}
            </Sel>
          </div>
          <div>
            <Lbl>Students</Lbl>
            <Sel value={onlyStudent} onChange={(v) => { setOnlyStudent(v); setIssued(null); }} disabled={!sectionId}>
              <option value="">Whole section</option>
              {students.map((s) => <option key={s.student_id} value={s.student_id} className="text-ink-800">{s.student_name}</option>)}
            </Sel>
          </div>
        </div>

        {sectionId && loading && (
          <p className="mt-4 flex items-center gap-2 text-sm text-slate-400"><Loader2 className="h-4 w-4 animate-spin" /> Working out the report cards…</p>
        )}
        {sectionId && error && <p className="mt-4 text-sm text-rose-600">{errText(error, "Couldn't load the report cards.")}</p>}

        {ready && (
          <div className="mt-4 space-y-2 text-sm">
            <p className="text-slate-500">
              {data.exams.length
                ? <>Built from {data.exams.length} released exam{data.exams.length === 1 ? "" : "s"}: {data.exams.join(", ")}.</>
                : <>No released exam of {data.class_label} is set to {term} yet.</>}
              {data.scheme ? <> Graded on <span className="font-semibold">{data.scheme}</span>.</> : <> Graded on the built-in scale (no default scheme in <Link href="/exam-management/grading-setup" className="font-semibold text-brand-700 hover:underline">Grading Setup</Link>).</>}
            </p>
            {data.held_back.length > 0 && (
              <p className="rounded-xl bg-amber-50 px-3.5 py-2.5 text-amber-800" data-testid="held-back-note">
                Not on these cards yet — results still held back: {data.held_back.join(", ")}. Release them under{" "}
                <Link href="/result-management/publish-exam-result" className="font-semibold underline">Publish Results</Link>.
              </p>
            )}
            {data.no_term.length > 0 && (
              <p className="rounded-xl bg-amber-50 px-3.5 py-2.5 text-amber-800">
                These released exams have no term, so they are on no report card: {data.no_term.join(", ")}. Set their term in{" "}
                <Link href="/exam-management/manage-exam" className="font-semibold underline">Exams</Link>.
              </p>
            )}
          </div>
        )}
      </section>

      {/* The steps in order, each with where it stands (Principal BUG-110). */}
      {sectionId && (
        <ol className="grid gap-3 sm:grid-cols-3" data-testid="report-card-steps">
          <li className="rounded-2xl border border-slate-100 bg-white p-4 shadow-sm">
            <p className="text-xs font-semibold uppercase tracking-wide text-slate-400">Step 1 · Release exam results</p>
            <p className={`mt-1 text-sm font-semibold ${ready && !data.held_back.length && data.exams.length ? "text-emerald-700" : "text-amber-700"}`}>
              {!ready ? "…" : data.held_back.length ? `${data.held_back.length} exam${data.held_back.length === 1 ? "" : "s"} still held back` : data.exams.length ? `${data.exams.length} exam${data.exams.length === 1 ? "" : "s"} released` : "No exam released for this term yet"}
            </p>
            <Link href="/result-management/publish-exam-result" className="mt-1 inline-block text-xs font-semibold text-brand-700 hover:underline">Publish Results</Link>
          </li>
          <li className={`rounded-2xl border p-4 shadow-sm ${step === "remarks" ? "border-brand-300 bg-brand-50/40" : "border-slate-100 bg-white"}`}>
            <p className="text-xs font-semibold uppercase tracking-wide text-slate-400">Step 2 · Remarks</p>
            <p className="mt-1 text-sm text-slate-600">The class teacher&apos;s remark on each card.</p>
            <button type="button" onClick={() => setStep("remarks")} className="mt-1 text-xs font-semibold text-brand-700 hover:underline">{canEdit ? "Write remarks" : "See remarks"}</button>
          </li>
          <li className={`rounded-2xl border p-4 shadow-sm ${step === "cards" ? "border-brand-300 bg-brand-50/40" : "border-slate-100 bg-white"}`}>
            <p className="text-xs font-semibold uppercase tracking-wide text-slate-400">Step 3 · Release report cards</p>
            <p className={`mt-1 text-sm font-semibold ${published ? "text-emerald-700" : "text-amber-700"}`}>{!ready ? "…" : published ? `Released ${fmt(data.published_at)}` : "Not released to families"}</p>
            <button type="button" onClick={() => setStep("cards")} className="mt-1 text-xs font-semibold text-brand-700 hover:underline">Check, issue and release</button>
          </li>
        </ol>
      )}

      {sectionId && step === "remarks" && (
        <ReportCardRemarksPanel sectionId={sectionId} term={term} label={`${classes.find((c) => c.id === classId)?.name ?? ""} · ${sectionsForClass.find((s) => s.id === sectionId)?.name ?? ""} · ${term}`} readOnly={!canEdit} />
      )}

      {ready && step === "cards" && cards.length > 0 && (
        <section className="rounded-2xl border border-slate-100 bg-white p-5 shadow-sm sm:p-6">
          <div className="mb-4 flex flex-wrap items-center justify-between gap-3 border-b border-slate-100 pb-3">
            <h2 className="flex items-center gap-2 text-base font-bold text-ink-900">
              <Trophy className="h-4 w-4 text-brand-600" /> {label}
              <span className="text-sm font-normal text-slate-400">{cards.length} student{cards.length === 1 ? "" : "s"} · {withResults} with results</span>
            </h2>
            <span className={`inline-flex items-center gap-1.5 rounded-full px-3 py-1 text-xs font-semibold ${published ? "bg-emerald-50 text-emerald-700" : "bg-amber-50 text-amber-700"}`}>
              {published ? <><Send className="h-3.5 w-3.5" /> Released {fmt(data.published_at)}</> : <><Lock className="h-3.5 w-3.5" /> Not released to families</>}
            </span>
          </div>

          <div className="mb-5 flex flex-wrap gap-3">
            <button onClick={() => setPrintOpen(true)} disabled={withResults === 0} className="inline-flex h-10 items-center gap-2 rounded-xl border border-slate-200 bg-white px-4 text-sm font-semibold text-slate-700 transition hover:bg-slate-50 disabled:opacity-50">
              <Printer className="h-4 w-4" /> Print working copy
            </button>
            <button onClick={() => issueMut.mutate(undefined)} disabled={withResults === 0 || issueMut.isPending} className="inline-flex h-10 items-center gap-2 rounded-xl border border-brand-200 bg-brand-50 px-4 text-sm font-semibold text-brand-700 transition hover:bg-brand-100 disabled:opacity-50">
              {issueMut.isPending ? <Loader2 className="h-4 w-4 animate-spin" /> : <FileBadge className="h-4 w-4" />} Issue numbered cards
            </button>
            {published ? (
              <button onClick={() => setConfirm("withdraw")} disabled={publishMut.isPending} className="inline-flex h-10 items-center gap-2 rounded-xl border border-slate-200 px-4 text-sm font-semibold text-ink-700 transition hover:bg-slate-50 disabled:opacity-50">
                <Undo2 className="h-4 w-4" /> Withdraw from families
              </button>
            ) : (
              <button onClick={() => setConfirm("publish")} disabled={withResults === 0 || publishMut.isPending} title={withResults === 0 ? "No released results for this term yet" : undefined} className="inline-flex h-10 items-center gap-2 rounded-xl bg-gradient-to-r from-accent-400 to-accent-500 px-5 text-sm font-semibold text-white transition hover:brightness-95 disabled:opacity-50">
                <Send className="h-4 w-4" /> Step 3: Release to students &amp; parents
              </button>
            )}
          </div>

          {issued && (
            <div className="mb-5 flex flex-wrap items-center justify-between gap-3 rounded-xl border border-brand-100 bg-brand-50/50 px-4 py-3">
              <p className="text-sm text-slate-600">
                Issued on your school&apos;s report-card template.{" "}
                <Link href="/setup/document-templates" className="font-semibold text-brand-700 hover:underline">Edit template</Link>
                {issued.reprinted > 0 && <> · {issued.reprinted} {issued.reprinted === 1 ? "was" : "were"} already issued for {term}, so this is the stored copy.</>}
              </p>
              <div className="flex flex-wrap gap-2">
                {issued.reprinted > 0 && (
                  <button onClick={() => setReissueOpen(true)} className="inline-flex h-9 items-center gap-2 rounded-lg border border-slate-200 bg-white px-3.5 text-sm font-semibold text-ink-700 transition hover:bg-slate-50">
                    <FileBadge className="h-4 w-4" /> Reissue with current figures
                  </button>
                )}
                <button onClick={() => printHtml(issued.html)} className="inline-flex h-9 items-center gap-2 rounded-lg bg-brand-600 px-3.5 text-sm font-semibold text-white transition hover:bg-brand-700">
                  <Printer className="h-4 w-4" /> Print
                </button>
                <button onClick={() => downloadHtml(issued.html, `Report cards ${issued.label}.html`)} className="inline-flex h-9 items-center gap-2 rounded-lg border border-brand-200 bg-white px-3.5 text-sm font-semibold text-brand-700 transition hover:bg-brand-50">
                  <Download className="h-4 w-4" /> Download
                </button>
              </div>
            </div>
          )}

          <div className="overflow-x-auto">
            <table className="w-full min-w-[560px] text-sm">
              <thead>
                <tr className="border-b border-slate-100 text-left text-xs uppercase tracking-wide text-slate-400">
                  <th className="py-2">Student</th>
                  <th className="py-2 text-right">Total</th>
                  <th className="py-2 text-right">%</th>
                  <th className="py-2 text-right">Grade</th>
                  <th className="py-2 text-right">Result</th>
                  <th className="py-2 text-right">Rank</th>
                </tr>
              </thead>
              <tbody>
                {cards.map(({ studentId, card: c }) => (
                  <tr key={studentId} className="border-b border-slate-50 last:border-0">
                    <td className="py-2 font-medium text-ink-800">{c.student_name}</td>
                    <td className="py-2 text-right tabular-nums text-ink-700">{c.subjects.length ? `${c.total_obtained}/${c.total_max}` : "—"}</td>
                    <td className="py-2 text-right tabular-nums text-ink-700">{c.percentage == null ? "—" : `${c.percentage}%`}</td>
                    <td className="py-2 text-right font-semibold text-slate-700">{c.grade ?? "—"}</td>
                    <td className="py-2 text-right">
                      <span className={c.result === "Pass" ? "text-emerald-600" : c.result === "Fail" ? "text-rose-600" : "text-slate-400"}>{c.result || "—"}</span>
                    </td>
                    <td className="py-2 text-right tabular-nums text-slate-500">{c.rank ?? "—"}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      )}

      {ready && step === "cards" && cards.length > 0 && (
        <section className="rounded-2xl border border-slate-100 bg-white p-5 shadow-sm sm:p-6">
          <h2 className="mb-4 flex items-center gap-2 border-b border-slate-100 pb-3 text-base font-bold text-ink-900"><FileText className="h-4 w-4 text-brand-600" /> Preview</h2>
          <div className="flex justify-center overflow-x-auto">
            <ReportCardView
              {...(cards.find((c) => c.hasResults) ?? cards[0])!}
              emptyNote={examType ? "No results recorded yet for the exams you included." : undefined}
            />
          </div>
        </section>
      )}
      {ready && step === "cards" && cards.length === 0 && (
        <p className="rounded-2xl border border-slate-100 bg-white p-6 text-center text-sm text-slate-500">No students in this section.</p>
      )}

      {printOpen && <PrintReportCardsModal cards={cards.filter((c) => c.hasResults)} onClose={() => setPrintOpen(false)} />}
      {reissueOpen && (
        <ConfirmModal
          title="Reissue report cards?"
          message={
            <div className="space-y-3">
              <p>The cards already issued for {term} are revoked (they stay on record, and their QR check says so) and new numbered cards are issued from today&apos;s marks.</p>
              <label className="block text-sm font-semibold text-slate-700">
                Reason
                <input value={reissueReason} onChange={(e) => setReissueReason(e.target.value)} maxLength={300} placeholder="e.g. Science marks corrected" className={`${inp} mt-1.5`} />
              </label>
            </div>
          }
          confirmLabel="Revoke & reissue"
          tone="danger"
          busy={issueMut.isPending}
          onClose={() => setReissueOpen(false)}
          onConfirm={() => {
            if (!reissueReason.trim()) return notify("Give a reason for reissuing");
            issueMut.mutate({ reason: reissueReason.trim() });
          }}
        />
      )}
      {confirm && (
        <ConfirmModal
          title={confirm === "publish" ? "Release report cards?" : "Withdraw report cards?"}
          message={confirm === "publish"
            ? <>Students and parents of {data?.class_label} will see their {term} report card in their portal and app.</>
            : <>Students and parents of {data?.class_label} will no longer see their {term} report card.</>}
          confirmLabel={confirm === "publish" ? "Release" : "Withdraw"}
          tone={confirm === "publish" ? "brand" : "danger"}
          busy={publishMut.isPending}
          onClose={() => setConfirm(null)}
          onConfirm={() => publishMut.mutate(confirm === "publish")}
        />
      )}
      <Toast message={toast} />
    </div>
  );
}
