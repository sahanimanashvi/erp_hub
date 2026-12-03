"use client";

import { useEffect } from "react";
import { useRouter } from "@parent/navigation";
import { openAssistant } from "@skolar/ui";

/**
 * The old AI Tutor page, which embedded the separate Skolar AI parent app in an
 * iframe. The portal's own assistant replaces it: this route opens that and
 * returns to the dashboard, so old links still lead somewhere real.
 */
export default function AiTutorRedirect() {
  const router = useRouter();
  useEffect(() => {
    router.replace("/dashboard");
    // After the navigation settles, so the chat opens over the dashboard. Not
    // cancelled on unmount: replace() unmounts this page, and on a built site it
    // does so inside the 300 ms, so cancelling meant the chat never opened (PAI-001).
    setTimeout(openAssistant, 300);
  }, [router]);
  return null;
}
