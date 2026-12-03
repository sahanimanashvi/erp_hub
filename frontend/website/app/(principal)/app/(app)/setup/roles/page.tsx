"use client";

/**
 * Setup → Roles & Permissions has become Members & Access.
 *
 * This screen saved a grid of module checkboxes into a settings document that
 * nothing enforced — the backend's permissions come from each member's role,
 * which Members & Access sets. Per-module access for staff designations is on
 * Employee → Designation.
 *
 * Kept as a redirect so bookmarks and older links still land somewhere real.
 */

import { useEffect } from "react";
import { useRouter } from "@principal/navigation";

export default function RolesMoved() {
  const router = useRouter();
  useEffect(() => { router.replace("/members"); }, [router]);
  return null;
}
