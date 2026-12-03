"use client";

import { useState } from "react";
import { Loader2, X } from "lucide-react";
import { api, type CourseMaterial } from "@skolar/api";
import { useMyClasses } from "@staff/lib/my-classes";

/**
 * Set or change which class sees a lesson plan or resource already uploaded, so a
 * file saved before uploads asked for a class can be shared without uploading it
 * again (Student BUG-003). "Only me" takes it back. The API lets only the
 * teacher who uploaded it, or the principal, change it.
 */
export function MaterialClassModal({ material, onClose, onSaved }: { material: CourseMaterial; onClose: () => void; onSaved: (msg: string) => void }) {
  const myClasses = useMyClasses();
  const [section, setSection] = useState(material.section_id ?? "");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function save() {
    setBusy(true);
    setError(null);
    try {
      await api.updateCourseMaterial(material.id, { section_id: section || null, visible_to_students: !!section });
      onSaved(section ? "Shared with the class." : "Kept for you only.");
      onClose();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Couldn't change the class.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4" role="dialog" aria-modal="true" aria-label="Class">
      <div className="w-full max-w-sm rounded-2xl bg-white shadow-xl">
        <div className="flex items-center justify-between border-b border-slate-100 px-5 py-4">
          <h3 className="text-base font-bold text-ink-900">Which class sees it</h3>
          <button onClick={onClose} aria-label="Close" className="grid h-8 w-8 place-items-center rounded-lg border border-slate-200 text-slate-500 hover:bg-slate-50"><X className="h-4 w-4" /></button>
        </div>
        <div className="space-y-3 px-5 py-5">
          <p className="truncate text-sm font-medium text-ink-800">{material.title}</p>
          <select value={section} onChange={(e) => setSection(e.target.value)} className="w-full rounded-xl border border-slate-200 px-3.5 py-2.5 text-sm text-ink-800 outline-none focus:border-brand-500">
            <option value="">Only me (not shared with a class)</option>
            {myClasses.options.map((c) => <option key={c.sectionId} value={c.sectionId}>{c.label}</option>)}
          </select>
          <p className="text-xs text-slate-400">{section ? "Students of this class see it under Study Material." : "No student sees it."}</p>
          {error && <p role="alert" className="rounded-lg bg-rose-50 px-3 py-2 text-xs text-rose-600">{error}</p>}
        </div>
        <div className="flex justify-end gap-2 border-t border-slate-100 px-5 py-3">
          <button onClick={onClose} className="inline-flex h-10 items-center rounded-xl border border-slate-200 bg-white px-4 text-sm font-semibold text-slate-700 hover:bg-slate-50">Cancel</button>
          <button onClick={save} disabled={busy} className="inline-flex h-10 items-center gap-2 rounded-xl bg-gradient-to-r from-accent-400 to-accent-500 px-4 text-sm font-semibold text-white disabled:opacity-60">
            {busy && <Loader2 className="h-4 w-4 animate-spin" />} Save
          </button>
        </div>
      </div>
    </div>
  );
}
