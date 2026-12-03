"use client";

import { useEffect, useState } from "react";
import { usePathname, useRouter } from "@staff/navigation";
import { Loader2 } from "lucide-react";
import { ChatWidget, DemoBanner } from "@skolar/ui";
import { api } from "@skolar/api";
import { useAuth } from "@staff/lib/auth";
import { useAiAccess } from "@staff/lib/hooks";
import { Sidebar } from "@staff/components/shell/Sidebar";
import { ModuleGuard } from "@staff/components/shell/ModuleGuard";
import { PlanGuard } from "@staff/lib/plan-modules";
import { Topbar } from "@staff/components/shell/Topbar";
import { ImpersonationBanner } from "@staff/components/shell/ImpersonationBanner";

export default function AppLayout({ children }: { children: React.ReactNode }) {
  const { status, logout } = useAuth();
  const router = useRouter();
  const pathname = usePathname();
  const [navOpen, setNavOpen] = useState(false);
  const office = pathname === "/office" || pathname.startsWith("/office/");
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
      {/* data-app-chrome marks everything that belongs to the app and not to
          the page — see the @media print block in globals.css. It was all
          printing: rail, top bar and chat bubble over every report. */}
      <div data-app-chrome>
        <Sidebar open={navOpen} onClose={() => setNavOpen(false)} />
      </div>
      <div className="lg:pl-64" data-app-content>
        {/* One sticky group, not two.
            Topbar is `sticky top-0 z-30`. A banner placed above it with a sticky
            of its own would pin to the same `top: 0`, and the two would sit on
            top of each other the moment the page scrolled. Nesting the Topbar's
            sticky inside this one makes the pair move together instead: the
            inner element's containing block becomes this div, which is exactly
            as tall as its contents, so it never travels. */}
        <div data-app-chrome className="sticky top-0 z-30">
          <ImpersonationBanner />
          <DemoBanner onExit={logout} />
          <Topbar onMenu={() => setNavOpen(true)} />
        </div>
        {/* School office pages fill this column edge to edge: the frame they
            open in has the page's own margins (OfficeFrame). */}
        <main className={office ? "w-full" : "w-full px-4 py-6 sm:px-6 sm:py-8 xl:px-10"}>
          <PlanGuard><ModuleGuard>{children}</ModuleGuard></PlanGuard>
        </main>
      </div>
      <div data-app-chrome>
        <TeacherChat />
      </div>
    </div>
  );
}

/** The assistant bubble — only when the school's plan includes the assistant.
 *  Its own component so the policy is asked for after sign-in, not before. */
function TeacherChat() {
  if (!useAiAccess().allows("assistant")) return null;
  return (
    <ChatWidget
      title="Teacher Assistant"
      ask={(q, cid) => api.assistantAsk({ question: q, persona: "teacher", conversation_id: cid ?? undefined })}
      loadQuota={() => api.assistantQuota("teacher")}
      submitLead={(lead) => api.assistantLead({ ...lead, persona: "teacher" })}
      suggestions={["My timetable today", "Students in my classes", "My leave status"]}
    />
  );
}
