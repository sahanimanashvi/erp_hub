"use client";

import { useEffect, useMemo, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { api, type StudentRecord } from "@skolar/api";
import { Loader2, MessageSquare } from "lucide-react";
import { Toast, useToast } from "@principal/components/actions";

/**
 * Report card remarks: the class teacher's remark per student, per term. A
 * step of Report Cards now, under the same Session / Class / Section / Term
 * (Principal BUG-110); it was a page of its own.
 *
 * Stored in one settings document (`report_card_remarks`) under
 * `byTerm["<sectionId>::<term>"][studentId]`, the same grouping the
 * co-scholastic grades use, and read by the server when it builds the card.
 * Remarks saved before terms existed (`byStudent`) are not tied to any term, so
 * they appear only as a hint to copy from, never on a card by themselves.
 */

const inp =
  "w-full rounded-xl border border-slate-200 px-3.5 py-2.5 text-sm text-ink-800 outline-none placeholder:text-slate-400 focus:border-brand-500 focus:ring-2 focus:ring-brand-100";

const SORT_BY = ["Name", "Roll No", "Admission No"];

type RemarksDoc = {
  byTerm?: Record<string, Record<string, string>>;
  /** Saved before remarks were per term. */
  byStudent?: Record<string, string>;
};

const fullName = (s: StudentRecord) => `${s.first_name} ${s.last_name ?? ""}`.trim();
function sortStudents(list: StudentRecord[], by: string): StudentRecord[] {
  const arr = [...list];
  if (by === "Roll No") arr.sort((a, b) => (a.roll_no ?? "").localeCompare(b.roll_no ?? "", undefined, { numeric: true }));
  else if (by === "Admission No") arr.sort((a, b) => (a.admission_no ?? "").localeCompare(b.admission_no ?? "", undefined, { numeric: true }));
  else arr.sort((a, b) => fullName(a).localeCompare(fullName(b)));
  return arr;
}

export function ReportCardRemarksPanel({ sectionId, term, label, readOnly = false }: {
  sectionId: string; term: string; label: string; readOnly?: boolean;
}) {
  const qc = useQueryClient();
  const [toast, notify] = useToast();
  const [sortBy, setSortBy] = useState("Name");
  const [remarks, setRemarks] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);

  const settingQ = useQuery({
    queryKey: ["setting", "report_card_remarks"],
    queryFn: () => api.getSetting<RemarksDoc>("report_card_remarks"),
  });
  const studentsQ = useQuery({ queryKey: ["students", sectionId], queryFn: () => api.students(sectionId), enabled: !!sectionId });
  const roster = useMemo(() => sortStudents((studentsQ.data?.items ?? []) as StudentRecord[], sortBy), [studentsQ.data, sortBy]);

  const groupKey = `${sectionId}::${term}`;
  const saved = settingQ.data?.value?.byTerm?.[groupKey];
  const legacy = settingQ.data?.value?.byStudent ?? {};
  // Re-seed whenever the section, term or stored document changes, so switching
  // never leaves another group's remarks on screen.
  useEffect(() => {
    setRemarks(saved ? { ...saved } : {});
  }, [groupKey, saved, settingQ.dataUpdatedAt]);

  const changed = roster.some((s) => (remarks[s.id] ?? "").trim() !== (saved?.[s.id] ?? ""));
  const written = roster.filter((s) => (remarks[s.id] ?? "").trim()).length;

  async function save() {
    if (!settingQ.data) return notify("The saved remarks haven't loaded yet. Try again in a moment");
    setBusy(true);
    try {
      // Re-read the stored document so remarks saved meanwhile for other
      // sections or terms are kept.
      const latest = (await api.getSetting<RemarksDoc>("report_card_remarks")).value ?? {};
      const clean = Object.fromEntries(Object.entries(remarks).map(([k, v]) => [k, v.trim()]).filter(([, v]) => v));
      const byTerm = { ...(latest.byTerm ?? {}), [groupKey]: clean };
      await api.putSetting<RemarksDoc>("report_card_remarks", { ...latest, byTerm });
      await qc.invalidateQueries({ queryKey: ["setting", "report_card_remarks"] });
      qc.invalidateQueries({ queryKey: ["section-report-cards", sectionId, term] });
      notify(`Remarks saved for ${term}`);
    } catch {
      notify("Couldn't save the remarks. Please try again.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="rounded-2xl border border-slate-100 bg-white p-5 shadow-sm sm:p-6">
      <div className="mb-4 flex flex-wrap items-center justify-between gap-3 border-b border-slate-100 pb-3">
        <h2 className="flex items-center gap-2 text-base font-bold text-ink-900">
          <MessageSquare className="h-4 w-4 text-brand-600" /> Remarks
          <span className="font-normal text-slate-400">· {label} · {written}/{roster.length} written</span>
        </h2>
        <label className="flex items-center gap-2 text-sm text-slate-600">
          Sort by
          <select value={sortBy} onChange={(e) => setSortBy(e.target.value)} className="rounded-lg border border-slate-200 px-2.5 py-1.5 text-sm">
            {SORT_BY.map((o) => <option key={o} value={o}>{o}</option>)}
          </select>
        </label>
      </div>
      {studentsQ.isLoading || settingQ.isLoading ? (
        <p className="flex items-center justify-center gap-2 py-10 text-slate-400"><Loader2 className="h-5 w-5 animate-spin" /> Loading…</p>
      ) : settingQ.isError ? (
        <p className="py-10 text-center text-sm text-rose-600">Couldn&apos;t load the saved remarks, so nothing can be saved over them. Reload the page to try again.</p>
      ) : (
        <>
          <div className="overflow-x-auto rounded-xl border border-slate-100">
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b border-slate-100 text-left text-xs font-semibold uppercase tracking-wide text-slate-400">
                  <th className="px-4 py-3">#</th><th className="px-4 py-3">Student</th><th className="px-4 py-3">Roll No</th><th className="px-4 py-3">Remark</th>
                </tr>
              </thead>
              <tbody>
                {roster.length === 0 ? (
                  <tr><td colSpan={4} className="px-4 py-10 text-center text-slate-400">No students in this section</td></tr>
                ) : roster.map((s, i) => (
                  <tr key={s.id} className="border-b border-slate-50 last:border-0 hover:bg-slate-50/60">
                    <td className="px-4 py-3 text-slate-500">{i + 1}</td>
                    <td className="px-4 py-3 font-medium text-ink-800">{fullName(s)}</td>
                    <td className="px-4 py-3 text-ink-700">{s.roll_no ?? "—"}</td>
                    <td className="px-4 py-3">
                      {readOnly ? (
                        <span className="text-ink-700">{remarks[s.id] || <span className="text-slate-300">—</span>}</span>
                      ) : (
                        <input
                          aria-label={`Remark for ${fullName(s)}`}
                          value={remarks[s.id] ?? ""}
                          maxLength={500}
                          onChange={(e) => setRemarks((p) => ({ ...p, [s.id]: e.target.value }))}
                          placeholder={legacy[s.id] ? `Earlier remark (no term): ${legacy[s.id]}` : "Enter remark…"}
                          className={inp}
                        />
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {!readOnly && (
            <div className="mt-4 flex justify-end">
              <button onClick={save} disabled={busy || !changed} className="inline-flex h-11 items-center gap-2 rounded-xl bg-gradient-to-r from-accent-400 to-accent-500 px-8 text-sm font-semibold text-white transition hover:brightness-95 disabled:opacity-60">
                {busy && <Loader2 className="h-4 w-4 animate-spin" />} {busy ? "Saving…" : "Save Remarks"}
              </button>
            </div>
          )}
        </>
      )}
      <Toast message={toast} />
    </section>
  );
}
