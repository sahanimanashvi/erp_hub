import { redirect } from "@staff/navigation";

/**
 * Profile and Settings were nearly the same page (Teacher TEST 2 BUG-024).
 * They are one page now, Account. This address opens its Profile tab, so old
 * links and bookmarks still land.
 */
export default function ProfilePage() {
  redirect("/account?tab=profile");
}
