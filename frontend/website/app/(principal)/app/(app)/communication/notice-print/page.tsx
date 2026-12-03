import { redirect } from "@principal/navigation";

/**
 * Notice Print is part of Notices now (Principal BUG-356).
 *
 * Notices, Notice Board and Notice Print were three pages doing one job: Notice
 * Print wrote and printed a notice and kept templates, Notice Board published
 * one to the boards. They are one page at /app/communication/notice-board - the
 * rich-text editor, the A4 print and the template list (with Edit and Disable)
 * all live there, over the same "comm-notice-print" template records, so no
 * saved template is lost. This redirect keeps old links and bookmarks working.
 */
export default function NoticePrintRedirect() {
  redirect("/communication/notice-board");
}
