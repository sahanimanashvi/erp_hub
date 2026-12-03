import { redirect } from "@parent/navigation";

/**
 * Settings is part of Account now (Parent TEST 2 BUG-07, Parent BUG-124). This
 * address opens its Security tab — sign-in email and password, what the old
 * page led with — and the notification, app, payment and privacy settings are
 * the tabs beside it. Old links and bookmarks still land.
 */
export default function SettingsPage() {
  redirect("/account?tab=security");
}
