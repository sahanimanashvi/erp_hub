"use client";

import { useEffect } from "react";
import { Loader2 } from "lucide-react";
import { aiLabOffered } from "@skolar/ui";
import { useRouter } from "@staff/navigation";
import { NAV } from "@staff/lib/nav";
import { useAiAccess, useModuleAccess } from "@staff/lib/hooks";

const AI_LAB_URL = process.env.NEXT_PUBLIC_AI_LAB_URL ?? "";

/** The AI Studio tools, in menu order: the entries under the AI Studio header. */
const AI_TOOLS = (() => {
  const at = NAV.findIndex((i) => i.header && i.label === "AI Studio");
  const out: typeof NAV = [];
  for (let i = at + 1; at >= 0 && i < NAV.length && NAV[i]!.child; i++) out.push(NAV[i]!);
  return out;
})();

/**
 * /ai used to be the AI Studio "Overview", a page of buttons that only opened the
 * tools the menu already lists (Teacher TEST 2 BUG-011). The menu now lists the
 * tools alone, and this address, kept for bookmarks and /ai-tools, opens the
 * first tool this teacher can use: the AI Assistant, unless the school's plan or
 * the teacher's grant leaves it out.
 */
export default function AiStudioRedirect() {
  const router = useRouter();
  const ai = useAiAccess();
  const { allowed, ready } = useModuleAccess();
  useEffect(() => {
    if (!ai.ready || !ready) return;
    const first = AI_TOOLS.find((t) => ai.allows(t.ai) && allowed(t.module, t.href) && (t.href !== "/ai/lab" || aiLabOffered(AI_LAB_URL)));
    router.replace(first?.href ?? "/ai/assistant");
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ai.ready, ready]);
  return (
    <div className="grid min-h-[50vh] place-items-center">
      <Loader2 className="h-7 w-7 animate-spin text-brand-600" />
    </div>
  );
}
