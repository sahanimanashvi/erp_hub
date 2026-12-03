"use client";

/**
 * Setup → Grading & Assessment has become Exam Management → Setup Exam Grading.
 *
 * This screen kept its grade bands in a settings document and copied them over
 * a grading scheme on every save — silently undoing edits made in Setup Exam
 * Grading, which edits the grading_schemes table that marks are actually
 * graded with. Its other switches (assessment weightage, promotion rules,
 * report-card options) were read by nothing.
 *
 * Kept as a redirect so bookmarks and older links still land somewhere real.
 */

import { useEffect } from "react";
import { useRouter } from "@principal/navigation";

export default function GradingMoved() {
  const router = useRouter();
  useEffect(() => { router.replace("/exam-management/grading-setup"); }, [router]);
  return null;
}
