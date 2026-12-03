import { redirect } from "@principal/navigation";

/**
 * Manage Exam Result's one-subject sheet is Manage All Exam Result with a
 * subject picked now (Principal BUG-104), so old links and bookmarks land there.
 */
export default function ManageExamResultRedirect() {
  redirect("/result-management/manage-all-exam-result");
}
