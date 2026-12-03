import { redirect } from "@student/navigation";

/**
 * Retired route.
 *
 * /ai-tutor embedded the external EduAI app in an iframe — a fourth AI surface
 * in a portal that already had three, and an orphan: nothing in the sidebar or
 * anywhere else linked to it. Between them the portal offered two controls both
 * labelled "AI Tutor" that opened completely different products.
 *
 * The in-portal tutor at /tutor is the one the sidebar points at and the one
 * backed by the student's own conversation history, so this sends anyone
 * holding an old link or bookmark there. EduAI is still reachable, clearly
 * labelled as itself, from the top bar.
 */
export default function AiTutorPage() {
  redirect("/tutor");
}
