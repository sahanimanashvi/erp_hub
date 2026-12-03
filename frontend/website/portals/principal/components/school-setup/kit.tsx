"use client";

/**
 * The small set of pieces every School Setup stage form is built from: inputs,
 * a section card, the shared data every stage reads, and the stage footer that
 * saves and moves on.
 */

import { createContext, useContext, useState, type ReactNode } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { ArrowLeft, ArrowRight, Loader2, Plus, Trash2 } from "lucide-react";
import { api, type AcademicYear, type SchoolClass, type Section, type StaffRecord } from "@skolar/api";
import { cn } from "@skolar/ui";
import { compareClasses } from "@principal/lib/class-order";

/** A React key for a form row that has not been saved yet. Not crypto.randomUUID:
 *  browsers only provide that on HTTPS or localhost, so the setup page crashed
 *  when opened by the server's IP over plain http. */
let rowSeq = 0;
export const rowKey = (): string => `row-${Date.now().toString(36)}-${(rowSeq++).toString(36)}`;

/* ---------- inputs ---------- */

export const inputCls =
  "h-10 w-full rounded-lg border border-slate-200 bg-white px-3 text-sm text-ink-900 outline-none transition placeholder:text-slate-400 focus:border-brand-500 focus:ring-2 focus:ring-brand-100 disabled:bg-slate-50 disabled:text-slate-500";

export function Field({ label, optional, required, className, children }: { label: string; optional?: boolean; required?: boolean; className?: string; children: ReactNode }) {
  return (
    <label className={cn("block min-w-0", className)}>
      <span className="mb-1.5 flex items-center gap-1.5 text-[13px] font-medium text-ink-900">
        {label}
        {required && <span className="text-rose-500" aria-label="required">*</span>}
        {optional && <span className="text-xs font-normal text-slate-400">Optional</span>}
      </span>
      {children}
    </label>
  );
}

export function Select({ value, onChange, options, placeholder, className, disabled }: {
  value: string;
  onChange: (v: string) => void;
  options: (string | { value: string; label: string })[];
  placeholder?: string;
  className?: string;
  disabled?: boolean;
}) {
  return (
    <select value={value} onChange={(e) => onChange(e.target.value)} disabled={disabled} className={cn(inputCls, "pr-8", className)}>
      {placeholder !== undefined && <option value="">{placeholder}</option>}
      {options.map((o) =>
        typeof o === "string" ? <option key={o} value={o}>{o}</option> : <option key={o.value} value={o.value}>{o.label}</option>,
      )}
    </select>
  );
}

/** A titled block inside a stage. One line of title, nothing more. */
export function Block({ title, action, className, children }: { title: string; action?: ReactNode; className?: string; children: ReactNode }) {
  return (
    <section className={cn("min-w-0 rounded-2xl border border-slate-200 bg-white p-5 shadow-soft", className)}>
      <div className="mb-4 flex items-center justify-between gap-3">
        <h3 className="text-base font-bold text-ink-900">{title}</h3>
        {action}
      </div>
      {children}
    </section>
  );
}

export function AddRowButton({ onClick, label = "Add row" }: { onClick: () => void; label?: string }) {
  return (
    <button type="button" onClick={onClick} className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 text-[13px] font-semibold text-ink-900 transition hover:bg-slate-50">
      <Plus className="h-4 w-4" /> {label}
    </button>
  );
}

export function RemoveButton({ onClick }: { onClick: () => void }) {
  return (
    <button type="button" onClick={onClick} aria-label="Remove row" className="grid h-10 w-10 shrink-0 place-items-center rounded-lg text-slate-400 transition hover:bg-red-50 hover:text-red-600">
      <Trash2 className="h-4 w-4" />
    </button>
  );
}

export function Chip({ children, tone = "slate" }: { children: ReactNode; tone?: "slate" | "brand" }) {
  return (
    <span className={cn("inline-flex items-center rounded-md px-2 py-0.5 text-xs font-semibold", tone === "brand" ? "bg-brand-50 text-brand-700" : "bg-slate-100 text-slate-600")}>
      {children}
    </span>
  );
}

export function Notice({ tone = "info", children }: { tone?: "info" | "error" | "success"; children: ReactNode }) {
  return (
    <div
      role={tone === "error" ? "alert" : undefined}
      className={cn(
        "rounded-xl px-4 py-3 text-sm",
        tone === "error" && "border border-red-100 bg-red-50 text-red-700",
        tone === "success" && "border border-emerald-100 bg-emerald-50 text-emerald-800",
        tone === "info" && "bg-slate-100 text-slate-600",
      )}
    >
      {children}
    </div>
  );
}

/** A message out of an API error, whichever shape it arrived in. */
export function errText(e: unknown): string {
  const x = e as { error?: { message?: string }; message?: string } | undefined;
  return x?.error?.message ?? x?.message ?? "Something went wrong.";
}

/* ---------- shared data ---------- */

export function useSessions() {
  const q = useQuery({ queryKey: ["academic-years"], queryFn: () => api.academicYears() });
  const items: AcademicYear[] = q.data?.items ?? [];
  return { sessions: items, current: items.find((s) => s.is_current) ?? null, loading: q.isLoading };
}

export function useClassesAndSections() {
  const cq = useQuery({ queryKey: ["classes"], queryFn: () => api.classes() });
  const sq = useQuery({ queryKey: ["sections"], queryFn: () => api.sections() });
  const classes: SchoolClass[] = [...(cq.data?.items ?? [])].sort(compareClasses);
  const sections: Section[] = sq.data?.items ?? [];
  return { classes, sections, loading: cq.isLoading || sq.isLoading };
}

export function useStaffList() {
  const q = useQuery({ queryKey: ["staff"], queryFn: () => api.staff() });
  const staff: StaffRecord[] = q.data?.items ?? [];
  return { staff, loading: q.isLoading };
}

export const staffName = (s: StaffRecord) => `${s.first_name} ${s.last_name ?? ""}`.trim();

/** Refresh the setup percentage and every list a stage wrote to. */
export function useRefresh() {
  const qc = useQueryClient();
  return (...keys: string[][]) => {
    qc.invalidateQueries({ queryKey: ["setup-completeness"] });
    keys.forEach((k) => qc.invalidateQueries({ queryKey: k }));
  };
}

/* ---------- stage navigation ---------- */

type Nav = { back?: { label: string; go: () => void }; next?: { label: string; go: () => void } };
export const StageNav = createContext<Nav>({});

/**
 * The footer every stage ends with. "Save and continue" runs the stage's save
 * (which returns false to stay put, e.g. on a validation error) and moves on.
 * When there is nothing new to save, the same button simply continues.
 */
export function StageFooter({ onSave, dirty, hint }: { onSave?: () => Promise<boolean>; dirty?: boolean; hint?: ReactNode }) {
  const nav = useContext(StageNav);
  const [busy, setBusy] = useState(false);

  const saveAndGo = async () => {
    if (onSave && dirty) {
      setBusy(true);
      try {
        const ok = await onSave();
        if (!ok) return;
      } finally {
        setBusy(false);
      }
    }
    nav.next?.go();
  };

  return (
    // Pinned to the bottom of the window; the page leaves room for it (pb-24).
    <div className="fixed inset-x-0 bottom-0 z-20 border-t border-slate-200 bg-white/95 px-4 py-3 backdrop-blur sm:px-8">
      <div className="flex flex-wrap items-center justify-between gap-3">
        {nav.back ? (
          <button type="button" onClick={nav.back.go} className="inline-flex h-10 items-center gap-2 rounded-xl px-3 text-sm font-semibold text-slate-600 transition hover:bg-slate-50">
            <ArrowLeft className="h-4 w-4" /> Back to {nav.back.label}
          </button>
        ) : (
          <span />
        )}
        <div className="flex items-center gap-3">
          {hint && <span className="text-[13px] font-medium text-slate-500">{hint}</span>}
          {onSave && dirty && !nav.next ? (
            <button type="button" onClick={saveAndGo} disabled={busy} className="inline-flex h-10 items-center gap-2 rounded-xl bg-brand-600 px-5 text-sm font-semibold text-white transition hover:bg-brand-700 disabled:opacity-60">
              {busy && <Loader2 className="h-4 w-4 animate-spin" />} Save
            </button>
          ) : nav.next ? (
            <button type="button" onClick={saveAndGo} disabled={busy} className="inline-flex h-10 items-center gap-2 rounded-xl bg-brand-600 px-5 text-sm font-semibold text-white transition hover:bg-brand-700 disabled:opacity-60">
              {busy && <Loader2 className="h-4 w-4 animate-spin" />}
              {dirty && onSave ? "Save and continue to" : "Continue to"} {nav.next.label}
              {!busy && <ArrowRight className="h-4 w-4" />}
            </button>
          ) : null}
        </div>
      </div>
    </div>
  );
}
