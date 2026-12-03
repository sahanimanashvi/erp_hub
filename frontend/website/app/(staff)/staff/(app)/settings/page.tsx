import { redirect } from "@staff/navigation";

/**
 * Settings is part of Account now (Teacher TEST 2 BUG-024): its Profile card
 * repeated Profile's, and its one action, Change Password, is on Account's
 * Security tab. This address opens that tab, so old links and bookmarks still
 * land.
 */
export default function SettingsPage() {
  redirect("/account?tab=security");
}
