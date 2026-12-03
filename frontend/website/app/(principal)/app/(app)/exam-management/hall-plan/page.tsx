import { redirect } from "@principal/navigation";

/**
 * Exam Hall Plan is a panel of Exam Sitting Plan now, where the plans are used
 * (Principal BUG-88), so old links and bookmarks land there.
 */
export default function ExamHallPlanRedirect() {
  redirect("/exam-management/sitting-plan#hall-plans");
}
