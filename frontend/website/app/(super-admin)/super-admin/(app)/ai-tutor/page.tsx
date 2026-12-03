import { redirect } from "@super-admin/navigation";

/**
 * The old AI Tutor page embedded the separate Skolar AI admin app. The AI is
 * now managed from this console (AI Usage, AI Models & Keys); this route stays
 * as a redirect so old links still land somewhere real.
 */
export default function AiTutorRedirect() {
  redirect("/ai/usage");
}
