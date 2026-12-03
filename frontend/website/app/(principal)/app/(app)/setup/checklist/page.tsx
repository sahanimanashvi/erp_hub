import { redirect } from "@principal/navigation";

/**
 * Setup Checklist showed the same areas and the same progress as School Setup,
 * from the same completeness API (Principal BUG-291). One place now: the old
 * address opens School Setup.
 */
export default function SetupChecklistRedirect() {
  redirect("/school-setup");
}
