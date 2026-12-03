/** One school newsletter, as GET /api/erp/newsletters gives it: the enabled
 *  issues the principal published on Communication > School Newsletter, for
 *  every role in the school (sheet round 11, BUG-162). */
export interface SchoolNewsletter {
  id: string;
  title: string;
  /** YYYY-MM-DD, the date the principal gave the issue; null when none was set. */
  publish_date: string | null;
  /** Plain text, as typed (line breaks kept). */
  body: string;
  created_at: string | null;
}
