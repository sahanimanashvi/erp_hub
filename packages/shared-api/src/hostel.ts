/** Hostel: rooms and beds, residents, gate passes and leave, complaints, mess, and monthly hostel fees. */

export type HostelGender = "any" | "boys" | "girls";
export type HostelRoomStatus = "active" | "maintenance" | "closed";

export interface HostelResident {
  allocation_id: string;
  student_id: string;
  name: string;
  admission_no: string | null;
  class_name: string | null;
  gender: string | null;
  from_date: string | null;
  meal_plan: string | null;
  monthly_fee: number;
  room_id: string;
  bed_no: number;
  block: string;
  room_no: string;
  /** The monthly fee's parts (sheet round 11, BUG-133): null on a stay given before they were kept apart. */
  room_fee?: number | null;
  mess_fee?: number | null;
}

export interface HostelRoom {
  id: string;
  block: string;
  room_no: string;
  floor: string | null;
  room_type: string | null;
  beds: number;
  for_gender: HostelGender;
  status: HostelRoomStatus;
  notes: string | null;
  bed_list: Array<{ bed_no: number; resident: HostelResident | null }>;
  occupied: number;
  free: number;
}

export interface HostelRoomInput {
  block: string;
  room_no: string;
  floor?: string | null;
  room_type?: string | null;
  beds: number;
  for_gender: HostelGender;
  status: HostelRoomStatus;
  notes?: string | null;
}

type Tally = { rooms: number; beds: number; occupied: number; free: number };
export interface HostelRooms {
  rooms: HostelRoom[];
  blocks: Array<Tally & { block: string }>;
  totals: Tally;
  /** Stays ended in the last 60 days because their session was over and the next had begun (Principal BUG-132). */
  ended_by_session?: Array<{ allocation_id: string; student_id: string; name: string | null; session: string; /** The session's last day, the stay's last day. */ last_day: string; /** The leaving day (last_day + 1), as a check-out stores it. */ to_date: string }>;
}

export type GatePassKind = "outing" | "leave";
export type GatePassStatus = "requested" | "approved" | "refused" | "out" | "returned" | "cancelled";

export interface GatePass {
  id: string;
  student_id: string;
  pass_no: string | null;
  kind: GatePassKind;
  reason: string;
  going_to: string | null;
  escort_name: string | null;
  escort_relation: string | null;
  escort_phone: string | null;
  leave_from: string;
  return_by: string;
  status: GatePassStatus;
  decided_at: string | null;
  refusal_reason: string | null;
  out_at: string | null;
  in_at: string | null;
  /** Out, and past the time it was due back. */
  overdue: boolean;
  /** Came back after the time it was due. */
  late: boolean;
  name: string;
  admission_no: string | null;
  room: string | null;
}

export interface GatePassList {
  items: GatePass[];
  counts: { requested: number; out: number; overdue: number; on_leave: number };
}

export interface GatePassInput {
  student_id: string;
  kind: GatePassKind;
  reason: string;
  going_to?: string | null;
  escort_name?: string | null;
  escort_relation?: string | null;
  escort_phone?: string | null;
  /** Local school time, "YYYY-MM-DDTHH:mm". */
  leave_from: string;
  return_by: string;
}

export type HostelComplaintCategory = "maintenance" | "electrical" | "plumbing" | "furniture" | "cleanliness" | "food" | "security" | "discipline" | "other";
export type HostelComplaintPriority = "low" | "normal" | "high" | "urgent";
export type HostelComplaintStatus = "open" | "in_progress" | "resolved" | "closed";

export interface HostelComplaint {
  id: string;
  category: HostelComplaintCategory;
  description: string;
  priority: HostelComplaintPriority;
  status: HostelComplaintStatus;
  assigned_to: string | null;
  resolution: string | null;
  raised_on: string;
  resolved_on: string | null;
  room_id: string | null;
  room: string | null;
  student_id: string | null;
  student: string | null;
  days_open: number;
}

export type HostelMeal = "breakfast" | "lunch" | "snacks" | "dinner";
export interface HostelMenuEntry {
  /** 0 = Monday. */
  weekday: number;
  meal: HostelMeal;
  items: string;
}

export interface HostelMessDay {
  date: string;
  weekday: number;
  residents: number;
  on_leave: number;
  meals: Array<{ meal: HostelMeal; items: string; expected: number; away: number }>;
}

export interface HostelSummary {
  rooms: number;
  beds: number;
  residents: number;
  out_now: number;
  overdue: number;
  requests: number;
  complaints: number;
}

export interface HostelBillingPreview {
  month: string;
  rows: Array<{
    student_id: string; name: string; admission_no: string | null; room: string; meal_plan: string | null; monthly_fee: number; days: number; days_in_month: number; amount: number; invoice_no: string | null;
    /** Sheet round 11: the stay's room and mess charges (null: never kept apart), the bill's lines, and the invoice's payment. */
    room_fee?: number | null; mess_fee?: number | null;
    lines?: Array<{ kind: "room" | "mess" | "other"; label: string; amount: number }>;
    invoice_id?: string | null; invoice_amount?: number | null; paid?: number | null; balance?: number | null; invoice_status?: string | null;
  }>;
  to_bill: number;
  total: number;
  already_billed: number;
}

/** Hostel fee due and payment tracking (sheet round 11, BUG-134 step 12). */
export interface HostelDues {
  items: Array<{ invoice_id: string; student_id: string | null; name: string | null; invoice_no: string | null; title: string; month: string; amount: number; paid: number; balance: number; due_date: string | null; status: string; overdue: boolean }>;
  totals: { billed: number; collected: number; due: number; overdue: number; students_owing: number };
}

/** Student hostel registration (sheet round 11, BUG-134 step 8). "left": allotted, and the stay has ended. */
export type HostelRegistrationStatus = "applied" | "allotted" | "cancelled" | "left";
export interface HostelRegistration {
  id: string;
  student_id: string;
  name: string;
  admission_no: string | null;
  class_name: string | null;
  gender: string | null;
  academic_year_id: string | null;
  session: string | null;
  applied_on: string;
  wanted_from: string | null;
  room_type: string | null;
  meal_plan: string | null;
  guardian_name: string | null;
  guardian_phone: string | null;
  notes: string | null;
  status: HostelRegistrationStatus;
  closed_reason: string | null;
  bed: { allocation_id: string; block: string; room_no: string; bed_no: number; monthly_fee: number; room_fee: number | null; mess_fee: number | null } | null;
}
export interface HostelRegistrationList {
  items: HostelRegistration[];
  counts: Record<"applied" | "allotted" | "cancelled" | "left", number>;
}
export interface HostelRegistrationInput {
  student_id: string;
  academic_year_id?: string | null;
  wanted_from?: string | null;
  room_type?: string | null;
  meal_plan?: string | null;
  guardian_name?: string | null;
  guardian_phone?: string | null;
  notes?: string | null;
}
/** A student whose admission form said Hostel Required: Yes, not yet registered or in a bed. */
export interface HostelRegistrationCandidate {
  student_id: string; name: string; admission_no: string | null; gender: string | null; class_name: string | null;
  academic_year_id: string | null; guardian_name: string | null; guardian_phone: string | null;
}
