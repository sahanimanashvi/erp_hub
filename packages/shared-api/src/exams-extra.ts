/** Exam tools: marks import from a sheet, the class merit list, performance analysis, and awards from results. */

export interface MarksImportResult {
  rows: number;
  matched: number;
  /** Sheet keys that match no student sitting the exam. */
  unknown: string[];
  errors: Array<{ row: number; student: string; subject: string; value: string; message: string }>;
  marks: number;
  changes: number;
  /** Admission numbers of students sitting the exam who are not in the sheet. */
  missing: string[];
  saved: boolean;
}

export interface MeritList {
  exam_id: string;
  exam_name: string;
  class_name: string | null;
  sections: string[];
  published: boolean;
  exam_ids: string[];
  subjects: string[];
  rows: Array<{
    student_id: string; name: string | null; admission_no: string | null; roll_no: string | null; section: string | null; section_id: string | null;
    total: number; max: number; percentage: number | null; grade: string | null; passed: boolean; class_rank: number | null; section_rank: number | null;
    subjects: Record<string, number | null>;
  }>;
  subject_toppers: Array<{ subject: string; marks: number | null; max: number; students: string[] }>;
}

export interface ExamAnalysis {
  exam_id: string;
  exam_name: string;
  class_name: string | null;
  students: number;
  with_result: number;
  average_pct: number | null;
  pass_pct: number | null;
  highest_pct: number | null;
  lowest_pct: number | null;
  distribution: Array<{ band: string; count: number }>;
  subjects: Array<{ subject: string; max: number; appeared: number; absent: number; passed: number; average: number | null; average_pct: number | null; highest: number | null; lowest: number | null; pass_pct: number | null; grades: Record<string, number> }>;
  sections: Array<{ section: string; students: number; average_pct: number; pass_pct: number; topper: string | null; topper_pct: number }>;
  top: Array<{ student_id: string; name: string | null; section: string | null; percentage: number; grade: string | null }>;
  need_help: Array<{ student_id: string; name: string | null; section: string | null; percentage: number; grade: string | null; failed_in: string[] }>;
}

export interface ExamAwardsResult {
  awards: Array<{ student_id: string; name: string | null; title: string; points: number; note: string }>;
  already: number;
  saved: boolean;
}
