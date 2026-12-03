"use client";

/**
 * Setup → Academic Year & Terms has become Class Management → Add Session.
 *
 * Both edited the academic_years table. This one also showed a hard-coded
 * checklist and hard-coded "upcoming dates", and kept terms and holidays in
 * record stores nothing else read — the school's real holidays are on the
 * Holiday Calendar, which every portal reads.
 *
 * Kept as a redirect so bookmarks and older links still land somewhere real.
 */

import { useEffect } from "react";
import { useRouter } from "@principal/navigation";

export default function AcademicYearMoved() {
  const router = useRouter();
  useEffect(() => { router.replace("/academics/session"); }, [router]);
  return null;
}
