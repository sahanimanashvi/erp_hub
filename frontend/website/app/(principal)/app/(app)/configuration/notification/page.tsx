"use client";

import { useEffect, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "@skolar/api";
import { ConfirmModal, Toast, useToast } from "@principal/components/actions";
import { PageTitle } from "@principal/components/shell/PageTitle";

const inp =
  "rounded-xl border border-slate-200 px-3.5 py-2.5 text-sm text-ink-800 outline-none placeholder:text-slate-400 focus:border-brand-500 focus:ring-2 focus:ring-brand-100";

/* ---------------- Reusable ON/OFF pill toggle ---------------- */
function Toggle({ on, onChange }: { on: boolean; onChange: () => void }) {
  return (
    <button
      type="button"
      onClick={onChange}
      aria-pressed={on}
      className={`inline-flex h-8 w-20 items-center rounded-full border px-1 text-xs font-bold transition ${
        on ? "justify-end border-emerald-500 bg-emerald-500 text-white" : "justify-start border-slate-300 bg-slate-100 text-slate-500"
      }`}
    >
      <span className="grid h-6 w-6 place-items-center rounded-full bg-white shadow" />
      <span className="px-2">{on ? "ON" : "OFF"}</span>
    </button>
  );
}

/* ---------------- Emerald checkbox ---------------- */
function Box({ checked, onChange }: { checked: boolean; onChange: () => void }) {
  return (
    <label className="inline-flex cursor-pointer items-center justify-center">
      <span
        className={`grid h-5 w-5 place-items-center rounded-md border transition ${
          checked ? "border-emerald-500 bg-emerald-500 text-white" : "border-slate-300 bg-white"
        }`}
      >
        {checked && (
          <svg viewBox="0 0 20 20" className="h-3.5 w-3.5" fill="currentColor">
            <path d="M8 13.5l-3.5-3.5 1.4-1.4L8 10.7l6.1-6.1 1.4 1.4z" />
          </svg>
        )}
      </span>
      <input type="checkbox" checked={checked} onChange={onChange} className="sr-only" />
    </label>
  );
}

/* ---------------- Card 2 data model ---------------- */
type Channel = "sms" | "email" | "app" | "whatsapp";
type NotifRow = { name: string; sms: boolean; email: boolean; app: boolean; whatsapp: boolean };

/** The whole screen, as one saved document. Every control here was local
 *  state: Update raised a toast, the page forgot everything on reload, and no
 *  event ever consulted any of it. */
type NotificationConfig = {
  absentTime: string;
  feeSmsDetail: boolean;
  regStartText: string;
  demandRemarks1: string;
  demandRemarks2: string;
  singlePageReceipt: boolean;
  studentDobRemove: boolean;
  attendanceSmsSkip: boolean;
  attendanceOutMinutes: string;
  notifications: NotifRow[];
};

const SETTING_KEY = "notification-config";

const CHANNELS: { key: Channel; label: string }[] = [
  { key: "sms", label: "SMS" },
  { key: "email", label: "Email" },
  { key: "app", label: "App Notification" },
  { key: "whatsapp", label: "WhatsApp" },
];

const NOTIF_SEED: NotifRow[] = [
  { name: "New Admission Notification", sms: true, email: false, app: true, whatsapp: true },
  { name: "On Fee Payment Notification", sms: true, email: false, app: true, whatsapp: true },
  { name: "Student Attendance In Notification", sms: true, email: false, app: true, whatsapp: true },
  { name: "Student Attendance Out Notification", sms: false, email: false, app: true, whatsapp: true },
  { name: "Employee Attendance In Notification", sms: false, email: false, app: true, whatsapp: false },
  { name: "Employee Attendance Out Notification", sms: false, email: false, app: true, whatsapp: false },
  { name: "Student Birthday Notification", sms: false, email: false, app: true, whatsapp: false },
  { name: "Employee Birthday Notification", sms: false, email: false, app: true, whatsapp: false },
  { name: "Employee Leave Apply Notification", sms: false, email: false, app: true, whatsapp: false },
  { name: "Employee Leave Approve Notification", sms: false, email: false, app: false, whatsapp: false },
  { name: "Student Absent Notification", sms: false, email: false, app: true, whatsapp: false },
  { name: "Parent Login Notification", sms: false, email: false, app: true, whatsapp: false },
  { name: "Student Promote Notification", sms: false, email: false, app: true, whatsapp: false },
  { name: "Homework Create Notification", sms: false, email: false, app: true, whatsapp: false },
  { name: "Daily Diary Create Notification", sms: false, email: false, app: true, whatsapp: false },
  { name: "Study Document Create Notification", sms: false, email: false, app: true, whatsapp: false },
  { name: "Online Registration Notification", sms: false, email: false, app: false, whatsapp: false },
];

/** "03:10 PM" <-> "15:10" for a time picker, the stored form kept (BUG-329). */
const to24 = (t: string) => {
  const m = /^(\d{1,2}):(\d{2}) ?(AM|PM)$/i.exec(t.trim());
  return m ? `${String((Number(m[1]) % 12) + (m[3]!.toUpperCase() === "PM" ? 12 : 0)).padStart(2, "0")}:${m[2]}` : "";
};
const to12 = (t: string) => {
  const [h, mm] = t.split(":").map(Number);
  return t ? `${String(((h! + 11) % 12) + 1).padStart(2, "0")}:${String(mm).padStart(2, "0")} ${h! >= 12 ? "PM" : "AM"}` : "";
};
/** The API's limits too (app/setting_rules.py, notification-config): BUG-332. */
const OUT_MIN = 5, OUT_MAX = 240;

const FEE_SMS_EXAMPLE =
  "Example :\nDear Raj Kumar,\nWe have received payment of Rs. 4500 from cash mode.\nAdmission Fee : 2500\nTuition Fee : 2000\nBook Charge : 500\nThank You.";

export default function NotificationConfigurationPage() {
  const [toast, notify] = useToast();
  const qc = useQueryClient();
  const saved = useQuery({
    queryKey: ["setting", SETTING_KEY],
    queryFn: () => api.getSetting<Partial<NotificationConfig>>(SETTING_KEY),
  });
  const save = useMutation({
    mutationFn: (value: NotificationConfig) => api.putSetting(SETTING_KEY, value),
    onSuccess: () => qc.invalidateQueries({ queryKey: ["setting", SETTING_KEY] }),
  });

  // Card 1 — Additional Configuration (pure local state)
  const [absentTime, setAbsentTime] = useState("03:10 PM");
  const [feeSmsDetail, setFeeSmsDetail] = useState(false);
  const [regStartText, setRegStartText] = useState("");
  // Starts empty: the school's own bank and UPI details, never a sample's.
  const [demandRemarks1, setDemandRemarks1] = useState("");
  const [demandRemarks2, setDemandRemarks2] = useState("");
  const [singlePageReceipt, setSinglePageReceipt] = useState(false);
  const [studentDobRemove, setStudentDobRemove] = useState(false);
  const [attendanceSmsSkip, setAttendanceSmsSkip] = useState(false);
  const [attendanceOutMinutes, setAttendanceOutMinutes] = useState("60");

  // Card 2 — Notification matrix
  const [notif, setNotif] = useState<NotifRow[]>(NOTIF_SEED);
  const toggleChannel = (name: string, key: Channel) =>
    setNotif((prev) => prev.map((r) => (r.name === name ? { ...r, [key]: !r[key] } : r)));
  // Search, and a whole column or row at a time (BUG-330, BUG-331).
  const [q, setQ] = useState("");
  const shown = notif.filter((r) => !q.trim() || r.name.toLowerCase().includes(q.trim().toLowerCase()));
  const shownNames = new Set(shown.map((r) => r.name));
  const columnAll = (key: Channel) => shown.length > 0 && shown.every((r) => r[key]);
  const setColumn = (key: Channel, on: boolean) => setNotif((prev) => prev.map((r) => (shownNames.has(r.name) ? { ...r, [key]: on } : r)));
  const setRow = (name: string, on: boolean) => setNotif((prev) => prev.map((r) => (r.name === name ? { ...r, sms: on, email: on, app: on, whatsapp: on } : r)));
  const setAll = (on: boolean) => setNotif((prev) => prev.map((r) => ({ ...r, sms: on, email: on, app: on, whatsapp: on })));
  const allOff = notif.every((r) => CHANNELS.every((c) => !r[c.key]));
  const [confirmAllOff, setConfirmAllOff] = useState(false);

  // Hydrate from the saved document once it arrives. Rows are matched by name
  // so a future addition to NOTIF_SEED appears with its defaults rather than
  // dropping off a school's saved matrix.
  useEffect(() => {
    const v = saved.data?.value;
    if (!v) return;
    if (v.absentTime) setAbsentTime(v.absentTime);
    if (typeof v.feeSmsDetail === "boolean") setFeeSmsDetail(v.feeSmsDetail);
    if (v.regStartText) setRegStartText(v.regStartText);
    if (typeof v.demandRemarks1 === "string") setDemandRemarks1(v.demandRemarks1);
    if (typeof v.demandRemarks2 === "string") setDemandRemarks2(v.demandRemarks2);
    if (typeof v.singlePageReceipt === "boolean") setSinglePageReceipt(v.singlePageReceipt);
    if (typeof v.studentDobRemove === "boolean") setStudentDobRemove(v.studentDobRemove);
    if (typeof v.attendanceSmsSkip === "boolean") setAttendanceSmsSkip(v.attendanceSmsSkip);
    if (v.attendanceOutMinutes) setAttendanceOutMinutes(v.attendanceOutMinutes);
    if (Array.isArray(v.notifications)) {
      const bySaved = new Map(v.notifications.map((r) => [r.name, r] as const));
      setNotif(NOTIF_SEED.map((r) => ({ ...r, ...(bySaved.get(r.name) ?? {}) })));
    }
  }, [saved.data]);

  function current(rows: NotifRow[] = notif): NotificationConfig {
    return {
      absentTime, feeSmsDetail, regStartText, demandRemarks1, demandRemarks2,
      singlePageReceipt, studentDobRemove, attendanceSmsSkip, attendanceOutMinutes,
      notifications: rows,
    };
  }

  // What Update refuses, said before it is sent (BUG-329, BUG-332).
  function problem(): string | null {
    if (!/^(0?[1-9]|1[0-2]):[0-5]\d ?(AM|PM)$/i.test(absentTime.trim())) return "Pick the time the absent alert is sent.";
    const mins = Number(attendanceOutMinutes);
    if (!/^\d{1,3}$/.test(attendanceOutMinutes.trim()) || mins < OUT_MIN || mins > OUT_MAX) return `The attendance-out delay is a whole number of minutes from ${OUT_MIN} to ${OUT_MAX}.`;
    return null;
  }

  async function persist(message: string) {
    const why = problem();
    if (why) return notify(why);
    try {
      await save.mutateAsync(current());
      notify(message);
    } catch (e) {
      notify(e instanceof Error ? e.message : "Couldn't save the configuration");
    }
  }

  return (
    <div className="w-full space-y-6">
      <PageTitle>{"Enable Disable Auto Notification"}</PageTitle>

      {/* ---------------- Card 1 ---------------- */}
      <section className="rounded-2xl border border-slate-100 bg-white p-5 shadow-sm sm:p-6">
        <h2 className="mb-4 border-b border-slate-100 pb-3 text-base font-bold text-ink-900">Additional Configuration</h2>

        <div className="overflow-x-auto rounded-xl border border-slate-100">
          <table className="w-full min-w-[820px] text-sm">
            <thead>
              <tr className="border-b border-slate-100 text-left text-xs font-semibold uppercase tracking-wide text-slate-400">
                <th className="px-4 py-3">Configuration Name</th>
                <th className="px-4 py-3">Configuration Value</th>
                <th className="px-4 py-3">Description</th>
              </tr>
            </thead>
            <tbody>
              <tr className="border-b border-slate-50 align-top">
                <td className="px-4 py-4 font-medium text-ink-800">Student Absent Alert Sent Time</td>
                <td className="px-4 py-4">
                  <input type="time" value={to24(absentTime)} onChange={(e) => setAbsentTime(to12(e.target.value))} className={`${inp} w-36`} />
                </td>
                <td className="whitespace-pre-line px-4 py-4 text-slate-500">
                  {"Example : 11:15 AM\n(Student which is absent alert will be sent at 11:15 AM)"}
                </td>
              </tr>

              <tr className="border-b border-slate-50 align-top">
                <td className="px-4 py-4 font-medium text-ink-800">Fee Payment In Detail Sms Enabled</td>
                <td className="px-4 py-4">
                  <Toggle on={feeSmsDetail} onChange={() => setFeeSmsDetail((v) => !v)} />
                </td>
                <td className="whitespace-pre-line px-4 py-4 font-medium text-ink-700">{FEE_SMS_EXAMPLE}</td>
              </tr>

              <tr className="border-b border-slate-50 align-top">
                <td className="px-4 py-4 font-medium text-ink-800">Student Registration Start Text</td>
                <td className="px-4 py-4">
                  <input value={regStartText} onChange={(e) => setRegStartText(e.target.value)} className={`${inp} w-40`} />
                </td>
                <td className="whitespace-pre-line px-4 py-4 text-slate-500">
                  {"Example 1 : EDU0001\nExample 2 : EDU0002\nExample 3 : EDU0003"}
                </td>
              </tr>

              <tr className="border-b border-slate-50 align-top">
                <td className="px-4 py-4 font-medium text-ink-800">Demand Receipt Remarks</td>
                <td className="px-4 py-4">
                  <textarea
                    value={demandRemarks1}
                    onChange={(e) => setDemandRemarks1(e.target.value)}
                    rows={4}
                    className={`${inp} w-72`}
                  />
                </td>
                <td className="whitespace-pre-line px-4 py-4 text-slate-500">
                  For example: how parents can pay — the school&apos;s account number and IFSC for NEFT/IMPS, and its UPI ID.
                </td>
              </tr>

              <tr className="border-b border-slate-50 align-top">
                <td className="px-4 py-4 font-medium text-ink-800">Demand Receipt Remarks</td>
                <td className="px-4 py-4">
                  <textarea
                    value={demandRemarks2}
                    onChange={(e) => setDemandRemarks2(e.target.value)}
                    rows={4}
                    className={`${inp} w-72`}
                  />
                </td>
                <td className="whitespace-pre-line px-4 py-4 text-slate-500">
                  Dear Parents, Send your child on scheduled time for exams. Student should bring their own pen/pencil etc.
                </td>
              </tr>

              <tr className="border-b border-slate-50 align-top">
                <td className="px-4 py-4 font-medium text-ink-800">Single Page Receipt Enable</td>
                <td className="px-4 py-4">
                  <Toggle on={singlePageReceipt} onChange={() => setSinglePageReceipt((v) => !v)} />
                </td>
                <td className="px-4 py-4 text-slate-500">This enables single receipt or double receipt in 1 page.</td>
              </tr>

              <tr className="border-b border-slate-50 align-top">
                <td className="px-4 py-4 font-medium text-ink-800">Student Dob Remove</td>
                <td className="px-4 py-4">
                  <Toggle on={studentDobRemove} onChange={() => setStudentDobRemove((v) => !v)} />
                </td>
                <td className="px-4 py-4 text-slate-500">This will remove dob details from student ID card print.</td>
              </tr>

              <tr className="border-b border-slate-50 align-top">
                <td className="px-4 py-4 font-medium text-ink-800">Attedance Sms Skip For App User</td>
                <td className="px-4 py-4">
                  <Toggle on={attendanceSmsSkip} onChange={() => setAttendanceSmsSkip((v) => !v)} />
                </td>
                <td className="px-4 py-4 text-slate-500">
                  This will stop sending attendance in/out SMS to students who registered on parent app.
                </td>
              </tr>

              <tr className="align-top">
                <td className="px-4 py-4 font-medium text-ink-800">Attendance Out Notification</td>
                <td className="px-4 py-4">
                  <div className="flex items-center gap-2 text-sm text-slate-700">
                    <span>After</span>
                    <input
                      type="number"
                      min={OUT_MIN}
                      max={OUT_MAX}
                      step={1}
                      value={attendanceOutMinutes}
                      onChange={(e) => setAttendanceOutMinutes(e.target.value.replace(/\D/g, "").slice(0, 3))}
                      className={`${inp} w-24`}
                    />
                    <span>Minutes of In Time</span>
                  </div>
                </td>
                <td className="px-4 py-4 text-slate-500">Default Attendance Out Setting is 60 Minutes; from {OUT_MIN} to {OUT_MAX} Minutes</td>
              </tr>
            </tbody>
          </table>
        </div>

        <div className="mt-5 flex justify-end border-t border-slate-100 pt-5">
          <button
            onClick={() => persist("Configuration updated ✓")}
            disabled={save.isPending}
            className="inline-flex h-11 items-center rounded-xl bg-emerald-600 px-8 text-sm font-semibold text-white transition hover:bg-emerald-700 disabled:opacity-60"
          >
            Update
          </button>
        </div>
      </section>

      {/* ---------------- Card 2 ---------------- */}
      <section className="rounded-2xl border border-slate-100 bg-white p-5 shadow-sm sm:p-6">
        <h2 className="mb-4 border-b border-slate-100 pb-3 text-base font-bold text-ink-900">Notification Configuration</h2>

        <div className="mb-3 flex flex-wrap items-center justify-between gap-3">
          <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search notifications" className={`${inp} w-64`} />
          <div className="flex gap-2">
            <button type="button" onClick={() => setAll(true)} className="h-9 rounded-lg border border-slate-200 px-3 text-sm font-semibold text-slate-700 hover:bg-slate-50">Turn all on</button>
            <button type="button" onClick={() => setAll(false)} className="h-9 rounded-lg border border-slate-200 px-3 text-sm font-semibold text-slate-700 hover:bg-slate-50">Turn all off</button>
          </div>
        </div>
        {allOff && (
          <p className="mb-3 rounded-xl bg-amber-50 px-4 py-2.5 text-sm text-amber-800">Every notification is off: nobody will be told about admissions, fees, attendance or homework.</p>
        )}
        {/* The list scrolls inside its card, with its heading kept in view (BUG-333). */}
        <div className="max-h-[32rem] overflow-auto rounded-xl border border-slate-100">
          <table className="w-full min-w-[720px] text-sm">
            <thead className="sticky top-0 z-10 bg-white">
              <tr className="border-b border-slate-100 text-left text-xs font-semibold uppercase tracking-wide text-slate-400">
                <th className="px-4 py-3">Notification Name</th>
                {CHANNELS.map((c) => (
                  <th key={c.key} className="px-4 py-3 text-center">
                    <div className="flex flex-col items-center gap-1.5">
                      {c.label}
                      <span title={`All ${c.label}`}><Box checked={columnAll(c.key)} onChange={() => setColumn(c.key, !columnAll(c.key))} /></span>
                    </div>
                  </th>
                ))}
                <th className="px-4 py-3 text-center">All</th>
              </tr>
            </thead>
            <tbody>
              {shown.length === 0 ? (
                <tr><td colSpan={CHANNELS.length + 2} className="px-4 py-6 text-center text-sm text-slate-400">No notification matches “{q}”.</td></tr>
              ) : shown.map((row) => {
                const all = CHANNELS.every((c) => row[c.key]);
                return (
                  <tr key={row.name} className="border-b border-slate-50 last:border-0 hover:bg-slate-50/60">
                    <td className="px-4 py-3 font-medium text-ink-800">{row.name}</td>
                    {CHANNELS.map((c) => (
                      <td key={c.key} className="px-4 py-3 text-center">
                        <Box checked={row[c.key]} onChange={() => toggleChannel(row.name, c.key)} />
                      </td>
                    ))}
                    <td className="px-4 py-3 text-center"><Box checked={all} onChange={() => setRow(row.name, !all)} /></td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>

        <div className="mt-5 flex justify-end border-t border-slate-100 pt-5">
          <button
            onClick={() => (allOff ? setConfirmAllOff(true) : persist("Notification settings updated ✓"))}
            disabled={save.isPending}
            className="inline-flex h-11 items-center rounded-xl bg-emerald-600 px-8 text-sm font-semibold text-white transition hover:bg-emerald-700 disabled:opacity-60"
          >
            Update
          </button>
        </div>
      </section>

      {confirmAllOff && (
        <ConfirmModal
          title="Turn every notification off?"
          message="Nobody will be told about admissions, fee payments, attendance, birthdays, leave or homework, on any channel."
          confirmLabel="Turn all off"
          tone="danger"
          busy={save.isPending}
          onClose={() => setConfirmAllOff(false)}
          onConfirm={() => { setConfirmAllOff(false); void persist("Every notification is off"); }}
        />
      )}
      <Toast message={toast} />
    </div>
  );
}
