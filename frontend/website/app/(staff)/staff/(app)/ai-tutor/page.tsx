import { redirect } from "@staff/navigation";

/**
 * The old AI Tutor page, which embedded the separate Skolar AI teacher app in
 * an iframe with the ERP token in its URL. The assistant now runs inside the
 * ERP; this route stays as a redirect so old links keep working.
 */
export default function AiTutorRedirect() {
  redirect("/ai/assistant");
}
