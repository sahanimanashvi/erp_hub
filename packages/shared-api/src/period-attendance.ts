/** Attendance by period and subject, beside the daily register. */

export type PeriodStatus = "present" | "absent" | "late";

export interface PeriodSlot {
  section_id: string;
  period_no: number;
  start_time: string | null;
  end_time: string | null;
  subject_id: string | null;
  subject: string | null;
  teacher_id: string | null;
  teacher: string | null;
  class_name: string | null;
  section_name: string | null;
  /** Students already marked for this period on the day. */
  marked: number;
  strength: number;
}

export interface PeriodSheet {
  date: string;
  section_id: string;
  period_no: number;
  slot: PeriodSlot | null;
  marked: boolean;
  subject: string | null;
  students: Array<{ student_id: string; name: string; roll_no: string | null; admission_no: string | null; status: PeriodStatus | null; day_status: string | null }>;
}

export interface SubjectAttendance {
  held: number;
  attended: number;
  absent: number;
  late: number;
  percent: number | null;
}

export interface PeriodAttendanceReport {
  from: string;
  to: string;
  subjects: string[];
  periods_held: Record<string, number>;
  students: Array<{ student_id: string; name: string; roll_no: string | null; admission_no: string | null; subjects: Record<string, SubjectAttendance>; held: number; attended: number; percent: number | null }>;
  below: number;
  short: Array<{ student_id: string; name: string; subject: string; percent: number; attended: number; held: number }>;
}

export interface StudentSubjectAttendance {
  from: string;
  to: string;
  held: number;
  attended: number;
  percent: number | null;
  subjects: Array<SubjectAttendance & { subject: string }>;
}

/** One day of a child's month, as the parent portal lays it out (Parent BUG-014 to 018). */
export interface ChildAttendanceDay {
  date: string;
  status: "present" | "absent" | "late" | "not_marked" | "holiday";
  holiday?: string;
  /** Set when the school held a day it is normally shut (a compensatory Sunday,
   *  a holiday called off): what the day usually is. */
  extra?: string;
  periods: Array<{ period_no: number; subject: string | null; status: PeriodStatus }>;
}

export interface ChildAttendanceMonth {
  from: string;
  to: string;
  days: ChildAttendanceDay[];
  school_days: number;
  marked: number;
  not_marked: number;
  present: number;
  absent: number;
  late: number;
  percent: number | null;
  periods_held: number;
  periods_attended: number;
  periods_percent: number | null;
  days_with_missed_periods: number;
}
