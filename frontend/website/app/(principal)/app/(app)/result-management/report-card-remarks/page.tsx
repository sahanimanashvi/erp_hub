import { redirect } from "@principal/navigation";

/**
 * Report Card Remarks is the Remarks step of Report Cards now (Principal
 * BUG-110), under the same Session / Class / Section / Term, so old links and
 * bookmarks open that step.
 */
export default function ReportCardRemarksRedirect() {
  redirect("/result-management/generate-report-card?step=remarks");
}
