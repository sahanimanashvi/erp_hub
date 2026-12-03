/** A student's documents and portfolio, and what students owe (for promotion). */

export type StudentDocStatus = "pending" | "verified" | "rejected" | "archived";

export interface StudentDocument {
  id: string;
  student_id: string;
  doc_type: string;
  type_label: string;
  title: string;
  file_name: string;
  content_type: string;
  size_bytes: number;
  status: StudentDocStatus;
  note: string | null;
  expires_on: string | null;
  expired: boolean;
  uploaded_at: string | null;
  verified_at: string | null;
  /** "admission_form" for a file attached on the admission form (read only, opened by its url). */
  source: "upload" | "admission_form";
  url?: string;
}

export interface StudentDocumentInput {
  doc_type: string;
  title?: string | null;
  file_name: string;
  content_type: string;
  /** Base64, or a data: URL. */
  file_data: string;
  expires_on?: string | null;
  note?: string | null;
}

export interface StudentDocumentRegister {
  doc_type: string;
  label: string;
  items: Array<{ student_id: string; name: string; admission_no: string | null; class_name: string | null; section_name: string | null; state: "verified" | "pending" | "rejected" | "expired" | "missing"; expires_on: string | null }>;
  counts: Record<"verified" | "pending" | "rejected" | "expired" | "missing", number>;
}

export interface StudentPortfolio {
  student: { id: string; name: string; admission_no: string; class_name: string | null; section_name: string | null; gender: string | null; date_of_birth: string | null; status: string; photo: string | null };
  history: Array<{ session: string | null; class_name: string | null; section_name: string | null; status: string; enrolled_on: string | null; left_on: string | null }>;
  attendance: Array<{ session: string; days: number; present: number; late: number; absent: number; percent: number }>;
  exams: Array<{
    exam_id: string; name: string; term: string | null; date: string | null; percentage: number; grade: string | null; rank: number | null; of: number; passed: boolean; published: boolean;
    subjects: Array<{ subject: string; marks: number | null; max: number; grade: string | null; absent: boolean }>;
  }>;
  achievements: Array<{ kind: string; title: string; category: string | null; points: number | null; date: string | null; note: string | null }>;
  activities: Array<{ kind: string; title: string; category: string | null; points: number | null; date: string | null; note: string | null }>;
  ratings: Array<{ category: string; average: number; count: number; latest_term: string | null }>;
  documents: { verified: number; on_file: number };
}

export type StudentFeeDues = Record<string, { outstanding: number; due_now: number; invoices: number }>;

/** One marked assignment on the parent's Grades page (Parent BUG-028). */
export interface ChildAssignmentGrade {
  id: string;
  /** ERP homework, or an assignment on an LMS course. */
  source: "homework" | "course";
  title: string;
  subject: string | null;
  task_type: string;
  submitted_at: string | null;
  is_late: boolean;
  /** As shown: the teacher's grade, or "14/20" worked out from marks. */
  grade: string;
  marks: number | null;
  max_marks: number | null;
  percent: number | null;
  feedback: string | null;
  /** The AI's mark, not yet confirmed by the teacher; left out of the average. */
  provisional: boolean;
}

export interface ChildAssignmentGrades {
  items: ChildAssignmentGrade[];
  /** The assignments' own figures, separate from the exam Overall. */
  summary: { graded: number; scored: number; average_percent: number | null };
}
