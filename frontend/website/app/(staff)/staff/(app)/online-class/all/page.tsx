import { redirect } from "@staff/navigation";

/**
 * All Scheduled Online Classes repeated the list on Online Classes without its
 * Start, Edit and Cancel (Teacher BUG-003). One page now: this address opens it,
 * at the list, so old links still land.
 */
export default function TeacherAllOnlineClassesPage() {
  redirect("/online-class/schedule#classes");
}
