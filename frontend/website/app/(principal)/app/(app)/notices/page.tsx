import { redirect } from "@principal/navigation";

/**
 * There is one notice board, and it lives at /app/communication/notice-board:
 * it posts real announcements, the feed the dashboard's Recent Notices tile,
 * the student, parent and staff boards and the apps all read.
 *
 * This route used to be a second Notices page over the generic records store
 * (module "notices"), which nothing reads. The dashboard's "Add Notice" and
 * "View All Notices" both opened it, so a notice added from the dashboard never
 * showed on the dashboard, or anywhere else (Principal BUG-002, second round).
 * Notices already saved here are listed on the Notice Board with a Publish
 * button (OldNoticesToPublish), so none of them is lost. This redirect keeps
 * old links, bookmarks and the sidebar entry working.
 */
export default function NoticesRedirect() {
  redirect("/communication/notice-board");
}
