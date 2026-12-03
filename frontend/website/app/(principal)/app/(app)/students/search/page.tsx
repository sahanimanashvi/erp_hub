"use client";

import { useEffect } from "react";
import { useRouter } from "@principal/navigation";

// Search Student has been merged into the single Students roster (/students),
// which already has search + edit + all actions. Redirect any old links there.
export default function Page() {
  const router = useRouter();
  useEffect(() => { router.replace("/students"); }, [router]);
  return null;
}
