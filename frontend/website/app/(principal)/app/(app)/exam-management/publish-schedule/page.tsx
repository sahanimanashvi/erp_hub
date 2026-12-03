import { redirect } from "@principal/navigation";

/**
 * Publish Exam Schedule is a button on each exam's row in Manage Exam now
 * (Publish / Unpublish, beside View Schedule), so it is no longer a menu entry
 * of its own (Principal BUG-82). Old links and bookmarks land on Manage Exam.
 */
export default function PublishExamScheduleRedirect() {
  redirect("/exam-management/manage-exam");
}
