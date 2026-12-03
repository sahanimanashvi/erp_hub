import { redirect } from "@staff/navigation";

/**
 * The old Holiday Calendar. Holidays are one filter of the Academic Calendar,
 * which also shows events, exam papers and meetings, the way the parent portal
 * does (Teacher TEST 2 BUG-018). Kept as a redirect so bookmarks and holiday
 * notifications land on the holiday view of the combined calendar.
 */
export default function HolidayCalendarRedirect() {
  redirect("/academic-calendar?show=holiday");
}
