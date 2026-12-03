import { redirect } from "@principal/navigation";

/**
 * View Exam Attendance was Student Exam Attendance with the cells locked. The
 * two are one page now, read-only for anyone who cannot mark attendance
 * (Principal BUG-98), so old links and bookmarks land there.
 */
export default function ViewExamAttendanceRedirect() {
  redirect("/exam-management/student-exam-attendance");
}
