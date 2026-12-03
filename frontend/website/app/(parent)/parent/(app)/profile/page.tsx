import { redirect } from "@parent/navigation";

/**
 * Profile and Settings repeated each other — the sign-in email, Change Password
 * and the linked children were on both (Parent TEST 2 BUG-07, Parent BUG-124).
 * They are one page now, Account. This address opens its Profile tab, so old
 * links and bookmarks still land.
 */
export default function ProfilePage() {
  redirect("/account?tab=profile");
}
