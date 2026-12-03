import { redirect } from "@principal/navigation";

/**
 * View Exam Schedule is a button on each exam's row in Manage Exam now, which
 * opens that exam's datesheet (with its CSV export) in place, so it is no
 * longer a menu entry of its own (Principal BUG-82). Old links and bookmarks
 * land on Manage Exam.
 */
export default function ViewExamScheduleRedirect() {
  redirect("/exam-management/manage-exam");
}
