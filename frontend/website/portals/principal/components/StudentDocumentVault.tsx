"use client";

import { useRef, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api, type StudentDocument } from "@skolar/api";
import { CheckCircle2, FileText, Upload, X } from "lucide-react";
import { errText, fmtDay } from "@principal/lib/ledger-ui";

/**
 * A student's own document files: upload one at a time with its type, open it, and mark it verified or rejected
 * once the office has seen the original. Archiving takes a file out of the list without losing it. (Files
 * attached on the admission form are shown in the card above, as before.)
 */

const STATUS_STYLE: Record<string, string> = {
  pending: "bg-amber-50 text-amber-700", verified: "bg-emerald-50 text-emerald-700", rejected: "bg-rose-50 text-rose-700", archived: "bg-slate-100 text-slate-500",
};
const ACCEPT = "application/pdf,image/jpeg,image/png,image/webp,application/msword,application/vnd.openxmlformats-officedocument.wordprocessingml.document";
const inp = "w-full rounded-xl border border-slate-200 px-3 py-2 text-sm outline-none focus:border-brand-500 focus:ring-2 focus:ring-brand-100";

/** Open a stored file in a new tab (PDF and images) or download it. */
export function openStoredFile(f: { file_name: string; file_type: string; file_data: string }) {
  const raw = f.file_data.startsWith("data:") ? f.file_data.split(",", 2)[1] ?? "" : f.file_data;
  const bin = atob(raw);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  const url = URL.createObjectURL(new Blob([bytes], { type: f.file_type || "application/octet-stream" }));
  if (/^(application\/pdf|image\/)/.test(f.file_type)) window.open(url, "_blank", "noopener");
  else {
    const a = document.createElement("a");
    a.href = url;
    a.download = f.file_name;
    a.click();
  }
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
}

const size = (n: number) => (n > 1048576 ? `${(n / 1048576).toFixed(1)} MB` : `${Math.max(1, Math.round(n / 1024))} KB`);

export function StudentDocumentVault({ studentId, readOnly = false }: { studentId: string; readOnly?: boolean }) {
  const qc = useQueryClient();
  const docsQ = useQuery({ queryKey: ["student-docs", studentId], queryFn: () => api.studentDocuments(studentId) });
  const typesQ = useQuery({ queryKey: ["student-doc-types"], queryFn: api.studentDocTypes, staleTime: Infinity });
  const fileRef = useRef<HTMLInputElement>(null);
  const [adding, setAdding] = useState(false);
  const [f, setF] = useState({ doc_type: "birth_certificate", title: "", expires_on: "" });
  const [picked, setPicked] = useState<File | null>(null);
  const [rejecting, setRejecting] = useState<StudentDocument | null>(null);
  const [why, setWhy] = useState("");
  const [msg, setMsg] = useState("");
  const done = (m: string) => {
    setMsg(m);
    qc.invalidateQueries({ queryKey: ["student-docs", studentId] });
  };

  const upload = useMutation({
    mutationFn: async () => {
      if (!picked) throw new Error("Choose a file");
      if (picked.size > 10 * 1024 * 1024) throw new Error("That file is larger than 10 MB");
      const data = await new Promise<string>((res, rej) => {
        const r = new FileReader();
        r.onload = () => res(String(r.result));
        r.onerror = () => rej(new Error("Could not read the file"));
        r.readAsDataURL(picked);
      });
      return api.uploadStudentDocument(studentId, { doc_type: f.doc_type, title: f.title.trim() || null, file_name: picked.name, content_type: picked.type, file_data: data, expires_on: f.expires_on || null });
    },
    onSuccess: (d) => {
      setAdding(false);
      setPicked(null);
      setF({ doc_type: "birth_certificate", title: "", expires_on: "" });
      done(`${d.title} uploaded; it waits to be verified`);
    },
    onError: (e) => setMsg(e instanceof Error && !("error" in e) ? e.message : errText(e, "Could not upload")),
  });
  const setStatus = useMutation({
    mutationFn: ({ d, status, note }: { d: StudentDocument; status: "verified" | "rejected" | "archived" | "pending"; note?: string }) =>
      api.updateStudentDocument(d.id, { status, ...(note ? { note } : {}) }),
    onSuccess: (d) => {
      setRejecting(null);
      setWhy("");
      done(`${d.title}: ${d.status}`);
    },
    onError: (e) => setMsg(errText(e, "Could not update")),
  });
  const open = useMutation({ mutationFn: (d: StudentDocument) => api.studentDocumentFile(d.id), onSuccess: openStoredFile, onError: (e) => setMsg(errText(e, "Could not open the file")) });
  const docs = (docsQ.data ?? []).filter((d) => d.source === "upload");

  return (
    <div className="rounded-2xl border border-slate-100 bg-white p-5 shadow-sm">
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <FileText className="h-4 w-4 text-brand-600" />
          <h2 className="font-semibold text-ink-900">Document Files</h2>
          {docs.length > 0 && <span className="text-xs text-slate-400">{docs.filter((d) => d.status === "verified").length} of {docs.length} verified</span>}
        </div>
        {!readOnly && !adding && (
          <button type="button" onClick={() => setAdding(true)} className="inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-sm font-semibold text-brand-700 hover:bg-brand-50">
            <Upload className="h-4 w-4" /> Upload
          </button>
        )}
      </div>
      {msg && <p className="mt-2 text-sm text-slate-600" role="status">{msg}</p>}
      {adding && (
        <div className="mt-4 grid gap-3 rounded-xl bg-slate-50 p-4 sm:grid-cols-2">
          <label className="text-xs font-semibold text-slate-600">
            Kind of document
            <select value={f.doc_type} onChange={(e) => setF({ ...f, doc_type: e.target.value })} className={`${inp} mt-1 bg-white`}>
              {(typesQ.data ?? []).map((t) => <option key={t.key} value={t.key}>{t.label}</option>)}
            </select>
          </label>
          <label className="text-xs font-semibold text-slate-600">
            Title (optional)
            <input value={f.title} onChange={(e) => setF({ ...f, title: e.target.value })} maxLength={200} className={`${inp} mt-1 bg-white`} />
          </label>
          <label className="text-xs font-semibold text-slate-600">
            Valid until (if it runs out)
            <input type="date" value={f.expires_on} onChange={(e) => setF({ ...f, expires_on: e.target.value })} className={`${inp} mt-1 bg-white`} />
          </label>
          <div className="text-xs font-semibold text-slate-600">
            File (PDF, photo or Word, up to 10 MB)
            <input ref={fileRef} type="file" accept={ACCEPT} onChange={(e) => setPicked(e.target.files?.[0] ?? null)} className="mt-1 block w-full text-sm font-normal" />
          </div>
          <div className="flex justify-end gap-2 sm:col-span-2">
            <button type="button" onClick={() => { setAdding(false); setPicked(null); }} className="rounded-lg px-3 py-2 text-sm font-semibold text-slate-600 hover:bg-white">Cancel</button>
            <button type="button" disabled={!picked || upload.isPending} onClick={() => upload.mutate()} className="rounded-lg bg-brand-600 px-4 py-2 text-sm font-semibold text-white hover:bg-brand-700 disabled:opacity-50">
              {upload.isPending ? "Uploading…" : "Upload"}
            </button>
          </div>
        </div>
      )}
      {docsQ.isLoading ? (
        <p className="mt-4 text-sm text-slate-400">Loading…</p>
      ) : docs.length === 0 ? (
        <p className="mt-4 text-sm text-slate-400">No document files yet.</p>
      ) : (
        <ul className="mt-4 divide-y divide-slate-50">
          {docs.map((d) => (
            <li key={d.id} className="flex flex-wrap items-center justify-between gap-3 py-2.5">
              <div className="min-w-0">
                <button type="button" onClick={() => open.mutate(d)} className="block truncate text-left text-sm font-medium text-ink-800 hover:text-brand-700 hover:underline">{d.title}</button>
                <p className="text-xs text-slate-400">
                  {d.type_label} · {size(d.size_bytes)} · {fmtDay(d.uploaded_at)}
                  {d.expires_on && <span className={d.expired ? " font-semibold text-rose-600" : ""}> · valid until {fmtDay(d.expires_on)}{d.expired ? " (expired)" : ""}</span>}
                  {d.note && ` · ${d.note}`}
                </p>
              </div>
              <div className="flex items-center gap-1">
                <span className={`rounded-md px-2 py-0.5 text-xs font-medium capitalize ${STATUS_STYLE[d.status]}`}>{d.status}</span>
                {!readOnly && d.status !== "verified" && (
                  <button type="button" onClick={() => setStatus.mutate({ d, status: "verified" })} className="inline-flex items-center gap-1 rounded-lg px-2 py-1 text-xs font-semibold text-emerald-700 hover:bg-emerald-50">
                    <CheckCircle2 className="h-3.5 w-3.5" /> Verify
                  </button>
                )}
                {!readOnly && d.status === "pending" && (
                  <button type="button" onClick={() => setRejecting(d)} className="rounded-lg px-2 py-1 text-xs font-semibold text-rose-600 hover:bg-rose-50">Reject</button>
                )}
                {!readOnly && (
                  <button type="button" onClick={() => setStatus.mutate({ d, status: "archived" })} className="rounded-lg px-2 py-1 text-xs font-semibold text-slate-500 hover:bg-slate-100">Archive</button>
                )}
              </div>
            </li>
          ))}
        </ul>
      )}
      {rejecting && (
        <div className="fixed inset-0 z-50 grid place-items-center bg-slate-900/40 p-4" role="dialog" aria-modal="true" aria-label="Reject document">
          <div className="w-full max-w-md rounded-2xl bg-white p-6 shadow-xl">
            <div className="flex items-start justify-between">
              <h2 className="text-lg font-bold text-ink-900">Reject {rejecting.title}</h2>
              <button type="button" onClick={() => setRejecting(null)} aria-label="Close" className="rounded-lg p-1 text-slate-400 hover:bg-slate-100"><X className="h-5 w-5" /></button>
            </div>
            <label className="mt-4 block text-sm font-semibold text-slate-700">
              Why (the family is told so they can send the right one)
              <input value={why} onChange={(e) => setWhy(e.target.value)} maxLength={500} placeholder="e.g. Photo is not readable" className={`${inp} mt-1`} />
            </label>
            <div className="mt-6 flex justify-end gap-2">
              <button type="button" onClick={() => setRejecting(null)} className="rounded-xl border border-slate-200 px-4 py-2 text-sm font-semibold">Back</button>
              <button type="button" disabled={why.trim().length < 2 || setStatus.isPending} onClick={() => setStatus.mutate({ d: rejecting, status: "rejected", note: why.trim() })} className="rounded-xl bg-rose-600 px-4 py-2 text-sm font-semibold text-white disabled:opacity-50">Reject</button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
