"use client";

import { useRef, useState } from "react";
import { ScanLine, CheckCircle2, XCircle } from "lucide-react";
import { api } from "@skolar/api";
import { PageTitle } from "@principal/components/shell/PageTitle";

type Scan = { code: string; time: string; student?: string; admission?: string; ok: boolean };

const today = () => new Date().toISOString().slice(0, 10);

export default function SmartCardAttendancePage() {
  const [on, setOn] = useState(false);
  const [code, setCode] = useState("");
  const [last, setLast] = useState<Scan | null>(null);
  const [log, setLog] = useState<Scan[]>([]);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const inputRef = useRef<HTMLInputElement | null>(null);

  // A swiped card number is the Smart Card Number captured on the admission form
  // (student.profile.smartCard): resolve it to the student and mark them present today.
  async function record() {
    const c = code.trim();
    if (!c) return;
    const time = new Date().toLocaleTimeString("en-IN", { hour: "2-digit", minute: "2-digit", second: "2-digit" });
    let scan: Scan = { code: c, time, ok: false };
    try {
      const { items } = await api.searchStudents(c, 10);
      const s = items.find((x) => String((x.profile as Record<string, unknown> | undefined)?.smartCard ?? "").trim().toLowerCase() === c.toLowerCase());
      if (s) {
        await api.markAttendanceBulk([{ person_type: "student", person_id: s.id, date: today(), status: "present", section_id: s.section_id ?? null }]);
        scan = { code: c, time, ok: true, student: `${s.first_name} ${s.last_name ?? ""}`.trim(), admission: s.admission_no };
      }
    } catch {
      scan = { code: c, time, ok: false };
    }
    setLast(scan);
    setLog((p) => [scan, ...p].slice(0, 20));
    setCode("");
    // Preview auto-closes after 2 seconds, mirroring the reference.
    if (timer.current) clearTimeout(timer.current);
    timer.current = setTimeout(() => setLast(null), 2000);
  }

  function toggle() {
    const next = !on;
    setOn(next);
    if (next) setTimeout(() => inputRef.current?.focus(), 50);
    else { setLast(null); setCode(""); }
  }

  return (
    <div className="w-full space-y-6">
      <PageTitle>{"RFID Card Attendance"}</PageTitle>

      <section className="rounded-2xl border border-slate-100 bg-white p-5 shadow-sm sm:p-6">
        <div className="mb-4 flex flex-wrap items-center justify-between gap-3 border-b border-slate-100 pb-3">
          <h2 className="flex items-baseline gap-2 text-base font-bold text-ink-900">
            Smart Card Attendance Preview <span className="text-sm font-normal text-slate-400">[auto close in 2 second]</span>
          </h2>
          <button onClick={toggle} className={`inline-flex h-8 w-20 items-center rounded-full border px-1 text-xs font-bold transition ${on ? "justify-end border-emerald-500 bg-emerald-500 text-white" : "justify-start border-slate-300 bg-slate-100 text-slate-500"}`}>
            <span className="grid h-6 w-6 place-items-center rounded-full bg-white text-[10px] text-slate-700 shadow">{on ? "" : ""}</span>
            <span className="px-2">{on ? "ON" : "OFF"}</span>
          </button>
        </div>

        {/* Scanner surface */}
        <div className="relative min-h-[360px] rounded-xl border border-slate-100 bg-slate-50/40 p-4" onClick={() => on && inputRef.current?.focus()}>
          {on ? (
            <>
              <input
                ref={inputRef}
                value={code}
                onChange={(e) => setCode(e.target.value)}
                onKeyDown={(e) => e.key === "Enter" && record()}
                placeholder="Tap / swipe a smart card, or type a card no and press Enter…"
                className="w-full bg-transparent text-lg text-ink-800 outline-none placeholder:text-slate-400"
                autoFocus
              />
              {last && (last.ok ? (
                <div className="mt-6 flex items-center gap-3 rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-emerald-800" data-testid="scan-result">
                  <CheckCircle2 className="h-6 w-6 text-emerald-600" />
                  <div>
                    <p className="font-semibold">{last.student} <span className="font-normal text-emerald-700">({last.admission})</span> — attendance marked</p>
                    <p className="text-xs text-emerald-600">Card <span className="font-mono">{last.code}</span> · {last.time}</p>
                  </div>
                </div>
              ) : (
                <div className="mt-6 flex items-center gap-3 rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-red-800" data-testid="scan-result">
                  <XCircle className="h-6 w-6 text-red-500" />
                  <div>
                    <p className="font-semibold">Card <span className="font-mono">{last.code}</span> — no student has this smart card number</p>
                    <p className="text-xs text-red-600">{last.time}</p>
                  </div>
                </div>
              ))}
              {log.length > 0 && (
                <div className="mt-6">
                  <p className="mb-2 text-xs font-semibold uppercase tracking-wide text-slate-400">Recent scans</p>
                  <ul className="space-y-1.5">
                    {log.map((s, i) => (
                      <li key={`${s.code}-${i}`} className="flex items-center justify-between rounded-lg bg-white px-3 py-2 text-sm shadow-sm">
                        <span className="font-mono text-slate-700">{s.code}{s.student ? <span className="ml-2 font-sans text-ink-800">{s.student}</span> : <span className="ml-2 font-sans text-red-500">unknown card</span>}</span>
                        <span className="text-slate-400">{s.time}</span>
                      </li>
                    ))}
                  </ul>
                </div>
              )}
            </>
          ) : (
            <div className="flex min-h-[320px] flex-col items-center justify-center gap-3 text-center text-slate-400">
              <span className="grid h-14 w-14 place-items-center rounded-2xl bg-slate-100 text-slate-400"><ScanLine className="h-7 w-7" /></span>
              <p className="font-semibold text-slate-500">Smart card reader is OFF</p>
              <p className="max-w-xs text-sm">Switch the toggle to <span className="font-semibold text-emerald-600">ON</span> to start capturing card swipes.</p>
            </div>
          )}
        </div>
      </section>
    </div>
  );
}
