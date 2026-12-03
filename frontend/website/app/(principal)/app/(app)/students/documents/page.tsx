"use client";

import { useMemo, useState } from "react";
import Link from "@principal/link";
import { useQuery } from "@tanstack/react-query";
import { api } from "@skolar/api";
import { FileSpreadsheet } from "lucide-react";
import { btnGhost, downloadCsv, Failed, fmtDay, Heading, Loading, Panel, Select, today } from "@principal/lib/ledger-ui";

/**
 * Document Register: for one kind of document (birth certificate, Aadhaar, transfer certificate…), every student in
 * a class or the whole school and whether it is on file and checked. Click a name to upload or verify on their page.
 */

const STATE_STYLE: Record<string, string> = {
  verified: "bg-emerald-50 text-emerald-700", pending: "bg-amber-50 text-amber-700", rejected: "bg-rose-50 text-rose-700",
  expired: "bg-rose-50 text-rose-700", missing: "bg-slate-100 text-slate-500",
};
const STATE_LABEL: Record<string, string> = { verified: "Verified", pending: "To check", rejected: "Rejected", expired: "Expired", missing: "Missing" };

export default function DocumentRegisterPage() {
  const [docType, setDocType] = useState("birth_certificate");
  const [section, setSection] = useState("");
  const [show, setShow] = useState("");
  const typesQ = useQuery({ queryKey: ["student-doc-types"], queryFn: api.studentDocTypes, staleTime: Infinity });
  const classesQ = useQuery({ queryKey: ["classes"], queryFn: () => api.classes() });
  const sectionsQ = useQuery({ queryKey: ["sections"], queryFn: () => api.sections() });
  const q = useQuery({ queryKey: ["doc-register", docType, section], queryFn: () => api.studentDocumentRegister(docType, section || undefined) });
  const sections = useMemo(() => {
    const cls = new Map((classesQ.data?.items ?? []).map((c) => [c.id, c.name] as const));
    // In the order /sections returns them: class teaching order (Nursery, LKG,
    // UKG, Class 1 … 12), then section. A text sort put Class 10 before Class 2 (Teacher BUG-005).
    return (sectionsQ.data?.items ?? []).map((s) => ({ id: s.id, label: `${cls.get(s.class_id) ?? "—"} - ${s.name}` }));
  }, [classesQ.data, sectionsQ.data]);
  const items = (q.data?.items ?? []).filter((i) => !show || i.state === show);
  const c = q.data?.counts;

  return (
    <div className="w-full space-y-5">
      <Heading title="Student Documents" />
      <div className="flex flex-wrap items-center gap-3">
        <Select value={docType} onChange={setDocType} className="w-64">
          {(typesQ.data ?? []).map((t) => <option key={t.key} value={t.key}>{t.label}</option>)}
        </Select>
        <Select value={section} onChange={setSection} className="w-56">
          <option value="">Whole school</option>
          {sections.map((s) => <option key={s.id} value={s.id}>{s.label}</option>)}
        </Select>
        {items.length > 0 && (
          <button
            type="button"
            className={`${btnGhost} ml-auto`}
            onClick={() => downloadCsv(`${docType}-register-${today()}`, ["Student", "Adm no", "Class", "Section", "Status", "Valid until"], items.map((i) => [i.name, i.admission_no, i.class_name, i.section_name, STATE_LABEL[i.state], i.expires_on]))}
          >
            <FileSpreadsheet className="h-4 w-4" /> Excel
          </button>
        )}
      </div>
      {c && (
        <div className="flex flex-wrap gap-2">
          {(["", "missing", "pending", "rejected", "expired", "verified"] as const).map((k) => (
            <button key={k} type="button" aria-pressed={show === k} onClick={() => setShow(k)} className={`h-10 rounded-xl border px-4 text-sm font-medium ${show === k ? "border-brand-500 bg-brand-50/50 text-brand-700" : "border-slate-200 text-slate-600 hover:border-brand-300"}`}>
              {k ? `${STATE_LABEL[k]} (${c[k]})` : `All (${q.data?.items.length ?? 0})`}
            </button>
          ))}
        </div>
      )}
      <Panel>
        {q.isLoading ? <Loading /> : q.isError ? <Failed error={q.error} /> : items.length === 0 ? (
          <p className="py-8 text-center text-sm text-slate-500">Nobody here.</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[640px] text-sm">
              <thead>
                <tr className="bg-slate-50 text-left text-xs font-semibold text-slate-500">
                  <th className="rounded-l-xl px-3 py-3">Student</th>
                  <th className="px-3 py-3">Class</th>
                  <th className="px-3 py-3">{q.data?.label}</th>
                  <th className="rounded-r-xl px-3 py-3">Valid until</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {items.map((i) => (
                  <tr key={i.student_id}>
                    <td className="px-3 py-2.5">
                      <Link href={`/students/${i.student_id}`} className="font-medium text-ink-900 hover:text-brand-700 hover:underline">{i.name}</Link>
                      <span className="block text-xs text-slate-400">{i.admission_no}</span>
                    </td>
                    <td className="px-3 py-2.5">{[i.class_name, i.section_name].filter(Boolean).join(" - ") || "—"}</td>
                    <td className="px-3 py-2.5"><span className={`rounded-md px-2 py-0.5 text-xs font-medium ${STATE_STYLE[i.state]}`}>{STATE_LABEL[i.state]}</span></td>
                    <td className="px-3 py-2.5 text-slate-600">{i.expires_on ? fmtDay(i.expires_on) : "—"}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Panel>
    </div>
  );
}
