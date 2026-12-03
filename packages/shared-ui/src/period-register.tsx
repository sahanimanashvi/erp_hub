"use client";

import { useCallback, useEffect, useState, type ReactNode } from "react";
import { CheckCheck, Clock, Loader2, Save } from "lucide-react";

/**
 * The period register: a day's periods, and for the one picked, who was there. Used by the teacher portal (their
 * own periods) and the principal portal (any class). The students start as the daily register has them: absent
 * for the day starts absent in every period. Loading and saving are passed in, so this package needs no API client.
 */

export type RegisterStatus = "present" | "absent" | "late";
export interface RegisterSlot {
  section_id: string; period_no: number; start_time: string | null; end_time: string | null; subject: string | null;
  teacher: string | null; class_name: string | null; section_name: string | null; marked: number; strength: number;
}
export interface RegisterSheet {
  subject: string | null; marked: boolean;
  students: Array<{ student_id: string; name: string; roll_no: string | null; status: RegisterStatus | null; day_status: string | null }>;
}

const OPTIONS: Array<{ key: RegisterStatus; label: string; on: string }> = [
  { key: "present", label: "P", on: "bg-emerald-500 text-white ring-emerald-500" },
  { key: "late", label: "L", on: "bg-amber-500 text-white ring-amber-500" },
  { key: "absent", label: "A", on: "bg-rose-500 text-white ring-rose-500" },
];
const todayIso = () => {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
};

export function PeriodRegister({
  loadPeriods, loadSheet, save, toolbar, emptyText = "No periods on the timetable for this day.", reloadKey,
}: {
  loadPeriods: (date: string) => Promise<RegisterSlot[]>;
  loadSheet: (sectionId: string, periodNo: number, date: string) => Promise<RegisterSheet>;
  save: (body: { section_id: string; date: string; period_no: number; records: Array<{ student_id: string; status: RegisterStatus }> }) => Promise<{ saved: number; subject: string; present: number; absent: number; late: number }>;
  toolbar?: ReactNode;
  emptyText?: string;
  reloadKey?: string;
}) {
  const [date, setDate] = useState(todayIso());
  const [slots, setSlots] = useState<RegisterSlot[] | null>(null);
  const [pick, setPick] = useState<RegisterSlot | null>(null);
  const [sheet, setSheet] = useState<RegisterSheet | null>(null);
  const [marks, setMarks] = useState<Record<string, RegisterStatus>>({});
  const [msg, setMsg] = useState("");
  const [busy, setBusy] = useState(false);

  const refresh = useCallback(() => {
    setSlots(null);
    loadPeriods(date).then(setSlots).catch(() => { setSlots([]); setMsg("Could not load the periods"); });
  }, [date, loadPeriods]);
  useEffect(() => { refresh(); setPick(null); setSheet(null); }, [refresh, reloadKey]);
  useEffect(() => {
    if (!pick) return;
    setSheet(null);
    loadSheet(pick.section_id, pick.period_no, date).then((s) => {
      setSheet(s);
      setMarks(Object.fromEntries(s.students.map((x) => [x.student_id, x.status ?? (x.day_status === "absent" ? "absent" : "present")])));
    }).catch(() => setMsg("Could not load the class list"));
  }, [pick, date, loadSheet]);

  // max= only limits the picker: a typed day after today is refused here too (and by the server on save).
  function pickDay(v: string) {
    if (!v) return;
    if (v > todayIso()) { setMsg("Attendance can't be marked for a day that hasn't happened yet"); return; }
    setMsg("");
    setDate(v);
  }

  async function submit() {
    if (!pick || !sheet) return;
    setBusy(true);
    setMsg("");
    try {
      const r = await save({ section_id: pick.section_id, date, period_no: pick.period_no, records: sheet.students.map((s) => ({ student_id: s.student_id, status: marks[s.student_id] ?? "present" })) });
      setMsg(`Saved ${r.subject}: ${r.present} present, ${r.late} late, ${r.absent} absent`);
      refresh();
    } catch (e) {
      setMsg((e as { error?: { message?: string } })?.error?.message ?? (e instanceof Error ? e.message : "Could not save"));
    } finally {
      setBusy(false);
    }
  }

  const absent = sheet ? sheet.students.filter((s) => marks[s.student_id] === "absent").length : 0;
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-end gap-3">
        {toolbar}
        <label className="text-sm font-semibold text-slate-700">
          Day
          <input type="date" value={date} max={todayIso()} onChange={(e) => pickDay(e.target.value)} className="mt-1 block h-11 rounded-xl border border-slate-200 px-3.5 text-sm outline-none focus:border-brand-500" />
        </label>
      </div>
      {msg && <p className="rounded-xl bg-slate-50 px-4 py-2.5 text-sm text-slate-700" role="status">{msg}</p>}
      {slots === null ? (
        <p className="flex items-center gap-2 py-6 text-sm text-slate-400"><Loader2 className="h-4 w-4 animate-spin" /> Loading…</p>
      ) : slots.length === 0 ? (
        <p className="rounded-2xl border border-slate-100 bg-white py-10 text-center text-sm text-slate-500">{emptyText}</p>
      ) : (
        <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
          {slots.map((s) => {
            const on = pick?.section_id === s.section_id && pick.period_no === s.period_no;
            const done = s.marked > 0;
            return (
              <button key={`${s.section_id}:${s.period_no}`} type="button" onClick={() => setPick(s)} aria-pressed={on}
                className={`rounded-2xl border p-4 text-left shadow-sm transition ${on ? "border-brand-500 bg-brand-50/60" : "border-slate-100 bg-white hover:border-brand-300"}`}>
                <p className="flex items-center gap-1.5 text-xs font-medium text-slate-500">
                  <Clock className="h-3.5 w-3.5" /> Period {s.period_no}{s.start_time ? ` · ${s.start_time}${s.end_time ? `–${s.end_time}` : ""}` : ""}
                </p>
                <p className="mt-1 font-bold text-ink-900">{s.subject ?? "—"}</p>
                <p className="text-xs text-slate-500">{[s.class_name && `${s.class_name}${s.section_name ? ` - ${s.section_name}` : ""}`, s.teacher].filter(Boolean).join(" · ")}</p>
                <p className={`mt-2 text-xs font-semibold ${done ? "text-emerald-700" : "text-amber-700"}`}>{done ? `Marked (${s.marked} of ${s.strength})` : "Not marked"}</p>
              </button>
            );
          })}
        </div>
      )}
      {pick && (
        <div className="rounded-2xl border border-slate-100 bg-white p-5 shadow-sm">
          <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 className="text-base font-bold text-ink-900">Period {pick.period_no} · {sheet?.subject ?? pick.subject ?? ""} · {pick.class_name}{pick.section_name ? ` - ${pick.section_name}` : ""}</h2>
              {sheet && <p className="text-xs text-slate-500">{sheet.students.length} students · {absent} absent{sheet.marked ? " · already marked; saving updates it" : ""}</p>}
            </div>
            <div className="flex gap-2">
              <button type="button" disabled={!sheet} onClick={() => sheet && setMarks(Object.fromEntries(sheet.students.map((s) => [s.student_id, "present" as RegisterStatus])))}
                className="inline-flex h-10 items-center gap-1.5 rounded-xl border border-slate-200 px-3.5 text-sm font-semibold text-ink-800 hover:border-brand-300 disabled:opacity-50">
                <CheckCheck className="h-4 w-4" /> All present
              </button>
              <button type="button" disabled={!sheet || busy || !sheet.students.length} onClick={submit}
                className="inline-flex h-10 items-center gap-1.5 rounded-xl bg-brand-600 px-4 text-sm font-semibold text-white hover:bg-brand-700 disabled:opacity-50">
                {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <Save className="h-4 w-4" />} Save
              </button>
            </div>
          </div>
          {!sheet ? (
            <p className="flex items-center gap-2 py-6 text-sm text-slate-400"><Loader2 className="h-4 w-4 animate-spin" /> Loading the class…</p>
          ) : (
            <ul className="divide-y divide-slate-50">
              {sheet.students.map((s) => (
                <li key={s.student_id} className="flex items-center justify-between gap-3 py-2">
                  <span className="min-w-0 text-sm">
                    <span className="mr-2 inline-block w-8 text-xs text-slate-400">{s.roll_no ?? ""}</span>
                    <span className="font-medium text-ink-900">{s.name}</span>
                    {s.day_status === "absent" && <span className="ml-2 text-xs text-rose-600">absent today</span>}
                  </span>
                  <span className="flex shrink-0 gap-1">
                    {OPTIONS.map((o) => (
                      <button key={o.key} type="button" aria-label={`${s.name} ${o.key}`} aria-pressed={marks[s.student_id] === o.key}
                        onClick={() => setMarks({ ...marks, [s.student_id]: o.key })}
                        className={`h-8 w-8 rounded-lg text-xs font-bold ring-1 ${marks[s.student_id] === o.key ? o.on : "text-ink-700 ring-slate-200 hover:bg-slate-50"}`}>
                        {o.label}
                      </button>
                    ))}
                  </span>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
    </div>
  );
}
