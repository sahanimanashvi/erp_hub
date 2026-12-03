import { redirect } from "@principal/navigation";

/**
 * View NonSubject Result was Manage NonSubject Result with the grades locked.
 * The two are one page now, view-only for anyone who cannot enter grades
 * (Principal BUG-108, BUG-109), so old links and bookmarks land there.
 */
export default function ViewNonSubjectResultRedirect() {
  redirect("/result-management/manage-nonsubject-result");
}
