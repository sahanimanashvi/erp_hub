"use client";

/**
 * Setup → Classes & Sections has become Class Management → Add Class.
 *
 * Both screens edited the same classes and sections tables, but this one
 * created classes with no academic session — so they fell out of every picker
 * that filters by session. Its section tools (class teacher, capacity, students
 * enrolled against capacity) now live in the Sections dialog on Add Class.
 *
 * Kept as a redirect so bookmarks and older links still land somewhere real.
 */

import { useEffect } from "react";
import { useRouter } from "@principal/navigation";

export default function ClassesMoved() {
  const router = useRouter();
  useEffect(() => { router.replace("/academics/class"); }, [router]);
  return null;
}
