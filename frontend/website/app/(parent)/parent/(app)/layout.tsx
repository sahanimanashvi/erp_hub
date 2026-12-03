"use client";

import { useEffect, useState } from "react";
import { usePathname, useRouter } from "@parent/navigation";
import { Loader2 } from "lucide-react";
import { ChatWidget, DemoBanner } from "@skolar/ui";
import { api } from "@skolar/api";
import { useAuth } from "@parent/lib/auth";
import { ChildProvider } from "@parent/lib/children";
import { Sidebar } from "@parent/components/shell/Sidebar";
import { Topbar } from "@parent/components/shell/Topbar";
import { PageTabs } from "@parent/components/shell/PageTabs";
import { PlanGuard } from "@parent/lib/plan-modules";

export default function AppLayout({ children }: { children: React.ReactNode }) {
  const { status, logout } = useAuth();
  const router = useRouter();
  const pathname = usePathname();
  const [navOpen, setNavOpen] = useState(false);
  // Full-screen dialogs open beside the sidebar, under the top bar (globals.css).
  useEffect(() => {
    document.documentElement.dataset.shell = "open";
    return () => {
      delete document.documentElement.dataset.shell;
    };
  }, []);

  // Close the drawer on navigation, or it stays over the page just opened.
  useEffect(() => setNavOpen(false), [pathname]);

  useEffect(() => {
    if (status === "unauthenticated" || status === "needs-school") router.replace("/login");
  }, [status, router]);

  if (status !== "authenticated") {
    return (
      <div className="grid min-h-screen place-items-center">
        <Loader2 className="h-8 w-8 animate-spin text-brand-600" />
      </div>
    );
  }

  return (
    <ChildProvider>
      <div className="min-h-screen bg-slate-50">
        <Sidebar open={navOpen} onClose={() => setNavOpen(false)} />
        {/* print:* — a printed page (Portfolio's Print) carries the page alone:
            no top bar, no rail and no room left for one. */}
        <div className="lg:pl-64 print:pl-0">
          {/* One sticky group, not two.
              Topbar is `sticky top-0 z-30`. A banner placed above it with a sticky
              of its own would pin to the same `top: 0`, and the two would sit on
              top of each other the moment the page scrolled. Nesting the Topbar's
              sticky inside this one makes the pair move together instead: the
              inner element's containing block becomes this div, which is exactly
              as tall as its contents, so it never travels. */}
          <div className="sticky top-0 z-30 print:hidden">
            <DemoBanner onExit={logout} />
            <Topbar onMenu={() => setNavOpen(true)} />
          </div>
          <main className="w-full px-4 py-6 sm:px-6 sm:py-8 xl:px-10"><PageTabs /><PlanGuard>{children}</PlanGuard></main>
        </div>
        <ChatWidget
          title="Parent Assistant"
          ask={(q, cid) => api.assistantAsk({ question: q, persona: "parent", conversation_id: cid ?? undefined })}
          loadQuota={() => api.assistantQuota("parent")}
          submitLead={(lead) => api.assistantLead({ ...lead, persona: "parent" })}
          suggestions={["My child's attendance", "Any homework due?", "Who are my children?"]}
          launcher={false}
        />
      </div>
    </ChildProvider>
  );
}
