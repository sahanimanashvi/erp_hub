import { redirect } from "@staff/navigation";

/**
 * The old AI Tools launcher. Its cards opened the separate Skolar AI app in an
 * iframe; the tools now live in the ERP under AI Studio. Kept as a redirect so
 * bookmarks and links in old notifications still land somewhere real.
 */
export default function AiToolsRedirect() {
  redirect("/ai");
}
