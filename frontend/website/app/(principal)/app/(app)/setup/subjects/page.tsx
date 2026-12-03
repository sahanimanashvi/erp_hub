"use client";

/**
 * Setup → Subjects has become Class Management → Add Subject.
 *
 * This screen kept its list in a settings document (`subjects_setup`) seeded
 * with a dozen made-up subjects and teachers. Nothing read that document: the
 * timetable, exams, subject mapping and the setup checklist all use the
 * subjects table, which Add Subject edits.
 *
 * Kept as a redirect so bookmarks and older links still land somewhere real.
 */

import { useEffect } from "react";
import { useRouter } from "@principal/navigation";

export default function SubjectsMoved() {
  const router = useRouter();
  useEffect(() => { router.replace("/academics/subject"); }, [router]);
  return null;
}
