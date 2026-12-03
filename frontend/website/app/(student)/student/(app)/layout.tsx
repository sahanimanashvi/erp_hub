"use client";

import { useEffect, useState } from "react";
import { usePathname, useRouter } from "@student/navigation";
import { Loader2 } from "lucide-react";
import { ChatWidget, DemoBanner } from "@skolar/ui";
import { api } from "@skolar/api";
import { useAuth } from "@student/lib/auth";
import { Sidebar } from "@student/components/shell/Sidebar";
import { Topbar } from "@student/components/shell/Topbar";
import { ImpersonationBanner } from "@student/components/shell/ImpersonationBanner";
import { PlanGuard } from "@student/lib/plan-modules";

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
    <div className="min-h-screen bg-slate-50">
      <Sidebar open={navOpen} onClose={() => setNavOpen(false)} />
      <div className="lg:pl-64">
        {/* One sticky group, not two.
            Topbar is `sticky top-0 z-30`. A banner placed above it with a sticky
            of its own would pin to the same `top: 0`, and the two would sit on
            top of each other the moment the page scrolled. Nesting the Topbar's
            sticky inside this one makes the pair move together instead: the
            inner element's containing block becomes this div, which is exactly
            as tall as its contents, so it never travels. */}
        <div className="sticky top-0 z-30">
          <ImpersonationBanner />
          <DemoBanner onExit={logout} />
          <Topbar onMenu={() => setNavOpen(true)} />
        </div>
        <main className="w-full px-4 py-6 sm:px-6 sm:py-8 xl:px-10"><PlanGuard>{children}</PlanGuard></main>
      </div>
      <ChatWidget
        ask={(q, cid) => api.assistantAsk({ question: q, persona: "student", conversation_id: cid ?? undefined })}
        loadQuota={() => api.assistantQuota("student")}
        submitLead={(lead) => api.assistantLead({ ...lead, persona: "student" })}
        suggestions={["What's my attendance?", "Any assignments due?", "My timetable for Monday"]}
      />
    </div>
  );
}
