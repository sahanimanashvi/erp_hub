import { redirect } from "@principal/navigation";

/**
 * Holiday Calendar was the Academic Calendar again with the events left out:
 * the same month grid over the same holidays (Principal BUG-030, BUG-040,
 * BUG-044). The Calendar shows both, with a Holidays filter, so this address
 * opens it for old links and bookmarks.
 */
export default function HolidayCalendarPage() {
  redirect("/academic-calendar");
}
