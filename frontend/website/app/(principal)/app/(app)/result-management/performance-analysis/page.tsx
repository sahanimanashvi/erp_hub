import { redirect } from "@principal/navigation";

/**
 * Performance Analysis is the Performance tab of Exam Analysis now (Principal
 * BUG-114), so old links and bookmarks open that tab.
 */
export default function PerformanceAnalysisRedirect() {
  redirect("/result-management/merit-list?tab=performance");
}
