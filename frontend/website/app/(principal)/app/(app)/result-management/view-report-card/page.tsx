import { redirect } from "@principal/navigation";

/**
 * View and Publish Report Card were the same filter as Generate Report Card with
 * one extra button each. All three steps now live on one page, so old links and
 * bookmarks land there.
 */
export default function ReportCardRedirect() {
  redirect("/result-management/generate-report-card");
}
