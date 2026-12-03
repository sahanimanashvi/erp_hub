import { redirect } from "@principal/navigation";

/**
 * Add Exam Result was the same one-subject sheet as Manage Exam Result
 * (Principal BUG-103), and both are Manage All Exam Result with a subject picked
 * now (BUG-104), so old links and bookmarks land there.
 */
export default function AddExamResultRedirect() {
  redirect("/result-management/manage-all-exam-result");
}
