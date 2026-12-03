"use client";

/**
 * Setup → Transport Setup has become Transport → Manage Transport Route.
 *
 * It was a second screen over the same routes and vehicles the Transport
 * module edits, without stops or drivers.
 *
 * Kept as a redirect so bookmarks and older links still land somewhere real.
 */

import { useEffect } from "react";
import { useRouter } from "@principal/navigation";

export default function TransportSetupMoved() {
  const router = useRouter();
  useEffect(() => { router.replace("/transport/route"); }, [router]);
  return null;
}
