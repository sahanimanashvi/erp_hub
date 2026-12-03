"use client";

/**
 * Add Employee Leave: the office filing leave for an employee.
 *
 * Was its own page and menu item; it now opens from a button on the Leave page
 * (sheet round 9, BUG-97). The old address still renders it.
 *
 * "Record past leave" (sheet round 10, BUG-98): round 9 refused every past day
 * here, which left HR no way to record a sick day after the fact. Ticking it
 * (off by default) lets the from date go back to the start of the current
 * session; the API accepts a past day only with the same flag (`backdated`),
 * and only on this office route. Self-service leave forms are unchanged.
 */

import { useMemo, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  api, ApiClientError, DEFAULT_LEAVE_TYPES, fmtDay, LEAVE_TYPES_SETTING, schoolToday,
  type LeaveTypeDef, type StaffRecord,
} from "@skolar/api";
import { SearchSelect } from "@principal/components/SearchSelect";
import { Lbl, LeaveSelect, leaveInp as inp } from "./bits";

type StoredTypes = { types: LeaveTypeDef[] };

/**
 * The earliest from date "Record past leave" allows, as the API's
 * hr.backdated_floor: the current session's start, or 1 January of this year
 * when the school has no current session dated (or it starts later).
 */
export function backdatedFloor(sessionStart: string | null | undefined, today: string): string {
  return sessionStart && sessionStart <= today ? sessionStart : `${today.slice(0, 4)}-01-01`;
}

export function AddEmployeeLeaveForm({ onDone, notify }: { onDone?: () => void; notify: (msg: string) => void }) {
  const qc = useQueryClient();
  const { data } = useQuery({ queryKey: ["staff"], queryFn: () => api.staff() });
  const empOptions = useMemo(
    () => ((data?.items ?? []) as StaffRecord[]).map((s) => {
      const name = `${s.first_name} ${s.last_name ?? ""}`.trim();
      return { value: s.id, label: s.employee_no ? `${name} (${s.employee_no})` : name };
    }),
    [data],
  );

  // The school's configured leave types — the same list the staff portal shows.
  const typesQ = useQuery({
    queryKey: ["setting", LEAVE_TYPES_SETTING],
    queryFn: async () => {
      try {
        return await api.getSetting<StoredTypes>(LEAVE_TYPES_SETTING);
      } catch {
        return null;
      }
    },
  });
  const leaveTypes = (typesQ.data?.value?.types ?? DEFAULT_LEAVE_TYPES).filter((t) => t.enabled);

  // No past dates on any leave form (sheet round 9, BUG-98), on the school's
  // clock; the server refuses the same.
  const hoursQ = useQuery({ queryKey: ["school-hours"], queryFn: () => api.schoolHours(), staleTime: 10 * 60_000, retry: false });
  const today = schoolToday(hoursQ.data ?? null);
  const yearsQ = useQuery({ queryKey: ["academic-years"], queryFn: () => api.academicYears() });
  const sessionStart = (yearsQ.data?.items ?? []).find((y) => y.is_current)?.start_date ?? null;
  const floor = backdatedFloor(sessionStart, today);
  const [backdated, setBackdated] = useState(false);
  // The first day the from date may take: today, or with the tick the floor.
  const earliest = backdated ? floor : today;

  const [empId, setEmpId] = useState("");
  const [leaveType, setLeaveType] = useState("");
  const [fromDate, setFromDate] = useState("");
  const [toDate, setToDate] = useState("");
  const [reason, setReason] = useState("");
  // The server's own refusal, kept on the form: a toast for
  // "Casual Leave balance is 2 day(s) — 5 requested" disappears before it has
  // been read, and it is the whole answer to why the request did not save.
  const [serverError, setServerError] = useState("");

  const createMut = useMutation({
    mutationFn: () =>
      api.createLeave({
        staff_id: empId, from_date: fromDate, to_date: toDate, leave_type: leaveType, reason: reason.trim() || undefined,
        // Sent only when it matters: a past from date with the tick on.
        ...(backdated && fromDate < today ? { backdated: true } : {}),
      }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["leave-all"] });
      qc.invalidateQueries({ queryKey: ["leave"] });
      qc.invalidateQueries({ queryKey: ["leave-balances"] });
      notify("Employee leave added");
      setServerError("");
      setEmpId(""); setLeaveType(""); setFromDate(""); setToDate(""); setReason(""); setBackdated(false);
      onDone?.();
    },
    onError: (e) => {
      // 409 = overlapping dates, 400 = over the assigned balance or a past day.
      const msg = e instanceof ApiClientError ? e.error.message
        : e instanceof Error ? e.message : "Couldn't add leave — try again.";
      setServerError(msg);
      notify(msg);
    },
  });

  function submit() {
    setServerError("");
    if (!empId) return notify("Please select an employee");
    if (!leaveType) return notify("Please select a leave type");
    if (!fromDate) return notify("From date is required");
    if (!toDate) return notify("To date is required");
    if (fromDate < today && !backdated) return notify("Leave cannot start on a past date. Pick today or a later date, or tick Record past leave.");
    if (fromDate < floor) return notify(`Past leave can be recorded back to ${fmtDay(floor)}, the start of the current session.`);
    if (toDate < fromDate) return notify("To date can't be before from date");
    createMut.mutate();
  }

  return (
    <div>
      <div className="grid gap-4 sm:grid-cols-2">
        <div>
          <Lbl req>Select Employee</Lbl>
          <SearchSelect value={empId} onChange={setEmpId} options={empOptions} placeholder="Search employee by name or ID…" emptyText="No employee matches" />
        </div>
        <div>
          <Lbl req>Leave Type</Lbl>
          <LeaveSelect value={leaveType} onChange={setLeaveType} options={leaveTypes.map((t) => ({ value: t.code, label: t.name }))} placeholder="Select…" />
        </div>
      </div>

      <div className="mt-4 grid gap-4 sm:grid-cols-2">
        <div><Lbl req>From Date</Lbl><input data-testid="leave-from" value={fromDate} min={earliest} onChange={(e) => setFromDate(e.target.value)} type="date" className={inp} /></div>
        <div><Lbl req>To Date</Lbl><input data-testid="leave-to" value={toDate} min={fromDate && fromDate > earliest ? fromDate : earliest} onChange={(e) => setToDate(e.target.value)} type="date" className={inp} /></div>
      </div>
      <label className="mt-3 flex items-start gap-2 text-sm text-slate-700">
        <input
          type="checkbox"
          data-testid="record-past-leave"
          checked={backdated}
          onChange={(e) => {
            const on = e.target.checked;
            setBackdated(on);
            // Unticked again: a past day already picked is cleared rather than left to be refused.
            if (!on && fromDate && fromDate < today) { setFromDate(""); setToDate(""); }
          }}
          className="mt-0.5"
        />
        <span>
          <span className="font-medium">Record past leave</span>
          <span className="block text-xs text-slate-500">
            {backdated
              ? `For leave already taken, such as a sick day: the from date can go back to ${fmtDay(floor)}, the start of the current session.`
              : "Tick to record leave already taken. Leave otherwise starts today or later."}
          </span>
        </span>
      </label>
      <div className="mt-4"><Lbl>Reason</Lbl><input value={reason} onChange={(e) => setReason(e.target.value)} placeholder="Optional — what the leave is for" className={inp} /></div>

      {serverError && (
        <p role="alert" className="mt-4 rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-sm font-medium text-rose-700">
          {serverError}
        </p>
      )}

      <div className="mt-5 flex justify-end border-t border-slate-100 pt-5">
        <button onClick={submit} disabled={createMut.isPending} className="inline-flex h-11 items-center rounded-xl bg-brand-600 px-8 text-sm font-semibold text-white transition hover:bg-brand-700 disabled:opacity-50">{createMut.isPending ? "Submitting…" : "Submit"}</button>
      </div>
    </div>
  );
}
