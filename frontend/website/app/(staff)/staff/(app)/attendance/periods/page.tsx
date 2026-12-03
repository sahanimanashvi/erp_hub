"use client";

import { useCallback } from "react";
import { api } from "@skolar/api";
import { PeriodRegister } from "@skolar/ui";

/** Period Attendance: the teacher's own periods for a day, from their timetable, and who was in each.
 *  The Period tab of Attendance (Teacher TEST 2 BUG-005); the tabs and the heading are attendance/layout.tsx.
 *  Unlike the daily register, any period the teacher teaches is theirs to mark, class teacher or not. */
export default function PeriodAttendancePage() {
  const loadPeriods = useCallback((date: string) => api.attendancePeriods(date, { mine: true }), []);
  const loadSheet = useCallback((s: string, n: number, d: string) => api.periodSheet(s, n, d), []);
  const save = useCallback((b: Parameters<typeof api.savePeriodSheet>[0]) => api.savePeriodSheet(b), []);
  return (
    <>
      <p className="mb-4 text-sm text-slate-500">Mark who is in each of your periods. Students marked absent for the day start as absent.</p>
      <PeriodRegister loadPeriods={loadPeriods} loadSheet={loadSheet} save={save} emptyText="You have no periods on the timetable for this day." />
    </>
  );
}
