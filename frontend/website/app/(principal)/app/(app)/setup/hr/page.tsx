"use client";

/**
 * Setup → HR Setup has been split back into the screens that own each part:
 * Employee → Department and Designation, Employee Leave → Leave Type and
 * Employee Salary → Manage Salary Head (all listed under Setup).
 *
 * Its departments, designations, payroll components and shifts lived in a
 * settings document nothing read, and its leave tab rewrote every leave type's
 * code on save — orphaning the allotments keyed by the old code.
 *
 * Kept as a redirect so bookmarks and older links still land somewhere real.
 */

import { useEffect } from "react";
import { useRouter } from "@principal/navigation";

export default function HrSetupMoved() {
  const router = useRouter();
  useEffect(() => { router.replace("/staff/department"); }, [router]);
  return null;
}
