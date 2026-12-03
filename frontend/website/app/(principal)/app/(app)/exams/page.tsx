import { redirect } from "@principal/navigation";

/**
 * The old Exams & Results page is gone: its "Enter Marks" stored a typed pass
 * percentage as the exam's result, and "Generate Report Card" did nothing.
 * Exams are managed on Manage Exam (marks are entered per paper, results
 * published from Publish Exam Result), so old links and bookmarks land there.
 */
export default function ExamsRedirect() {
  redirect("/exam-management/manage-exam");
}
