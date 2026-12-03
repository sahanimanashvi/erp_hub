"use client";

import { useEffect, useState } from "react";
import { usePathname, useRouter } from "@principal/navigation";
import { Loader2 } from "lucide-react";
import { ChatWidget, DemoBanner } from "@skolar/ui";
import { api } from "@skolar/api";
import { useAuth } from "@principal/lib/auth";
import { Sidebar } from "@principal/components/shell/Sidebar";
import { Topbar } from "@principal/components/shell/Topbar";
import { PageTitleProvider } from "@principal/components/shell/PageTitle";
import { PrintFooterBlock, PrintLetterhead } from "@principal/components/shell/PrintLetterhead";
import { BackendStatus } from "@principal/components/shell/BackendStatus";
import { LoadingBar } from "@principal/components/shell/LoadingBar";
import { ModalKeyboard } from "@principal/components/shell/ModalKeyboard";
import { WheelGuard } from "@principal/components/shell/WheelGuard";
import { PlanGuard } from "@principal/lib/plan-modules";
import { OfficeGuard } from "@principal/lib/office-access";
import { OfficeFramePage } from "@principal/components/shell/OfficeFramePage";
import { useInStaffFrame } from "@/lib/office-frame";

export default function AppLayout({ children }: { children: React.ReactNode }) {
  const { status, logout, activeSchool } = useAuth();
  const router = useRouter();
  const pathname = usePathname();
  // Shown inside the staff portal's School office: the page only (OfficeFramePage).
  const framed = useInStaffFrame();
  const [navOpen, setNavOpen] = useState(false);
  // The rail state lives here because this is what reserves the sidebar's width;
  // the sidebar only draws itself to match.
  const [navCollapsed, setNavCollapsed] = useState(false);
  // Full-screen dialogs open beside the sidebar, under the top bar (globals.css).
  useEffect(() => {
    document.documentElement.dataset.shell = framed ? "frame" : navCollapsed ? "rail" : "open";
    return () => {
      delete document.documentElement.dataset.shell;
    };
  }, [navCollapsed, framed]);
  // Read after mount, not in the initial state: localStorage does not exist on
  // the server, and seeding from it directly would hydrate against markup the
  // server rendered with the other width.
  const [navReady, setNavReady] = useState(false);

  // Close the drawer on navigation, or it stays over the page just opened.
  useEffect(() => setNavOpen(false), [pathname]);

  useEffect(() => {
    setNavCollapsed(localStorage.getItem("skolar:nav-collapsed") === "1");
    setNavReady(true);
  }, []);

  const toggleNavCollapsed = () =>
    setNavCollapsed((v) => {
      localStorage.setItem("skolar:nav-collapsed", v ? "0" : "1");
      return !v;
    });

  // While the drawer is over the page, the page behind it must not scroll —
  // on touch devices that scroll is what the user is actually dragging.
  useEffect(() => {
    if (!navOpen) return;
    // overflow:hidden alone leaves the window scrollable; pinning the body takes
    // the page's height away, so there is nothing left to scroll (refs RPT-128).
    const { overflow, position, top, width } = document.body.style;
    const y = window.scrollY;
    const path = window.location.pathname;
    document.body.style.overflow = "hidden";
    document.body.style.position = "fixed";
    document.body.style.top = `-${y}px`;
    document.body.style.width = "100%";
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && setNavOpen(false);
    window.addEventListener("keydown", onKey);
    return () => {
      Object.assign(document.body.style, { overflow, position, top, width });
      // Back where the user was, unless a link in the drawer opened a new page.
      if (window.location.pathname === path) window.scrollTo(0, y);
      window.removeEventListener("keydown", onKey);
    };
  }, [navOpen]);

  useEffect(() => {
    // In the staff portal's frame there is no sign-in here: the staff portal
    // hands its session over, and OfficeFramePage says when that has run out.
    if (framed) return;
    if (status === "unauthenticated" || status === "needs-school") router.replace("/login");
  }, [status, router, framed]);

  if (framed && status !== "loading") return <OfficeFramePage>{children}</OfficeFramePage>;

  if (status !== "authenticated") {
    return (
      <div className="grid min-h-screen place-items-center">
        <Loader2 className="h-8 w-8 animate-spin text-brand-600" />
      </div>
    );
  }

  return (
    <PageTitleProvider>
    <div className="min-h-screen bg-slate-50">
      <Sidebar
        open={navOpen}
        onClose={() => setNavOpen(false)}
        collapsed={navCollapsed}
      />
      {/* min-w-0 lets this column shrink below its content instead of pushing the
          page wider; overflow-x-clip contains any stray wide child without
          creating a scroll container (which would break the sticky Topbar). */}
      <div
        className={[
          "min-w-0 overflow-x-clip",
          navCollapsed ? "lg:pl-16" : "lg:pl-64",
          // Only animate once the stored state has been applied, or the very
          // first paint slides the page across for no reason.
          navReady ? "transition-[padding] duration-200 ease-out" : "",
        ].join(" ")}
      >
        <Topbar onMenu={() => setNavOpen(true)} collapsed={navCollapsed} onToggleCollapse={toggleNavCollapsed} />
        {/* One loading indicator for the whole portal, for the screens that
            fetch after their header has already painted. */}
        <LoadingBar />
        {/* The letterhead Setup → Print Header/Footer configures. Print-only, and
            absent entirely until the school has saved one. */}
        <main className="w-full px-4 py-6 sm:px-6 sm:py-8 xl:px-10">
          <PrintLetterhead />
          {/* One sentence, in the shell, when the API cannot be reached at all —
              so no screen is left sitting on a skeleton with nothing to say. */}
          <BackendStatus />
          <PlanGuard><OfficeGuard>{children}</OfficeGuard></PlanGuard>
          <PrintFooterBlock />
        </main>
      </div>
      {/* Focus in, Tab trapped, Escape out, focus back to the opener — for every
          hand-rolled dialog in the portal, not only the shared one. */}
      <ModalKeyboard />
      {/* The wheel scrolls the page, not a focused number box (Principal BUG-001). */}
      <WheelGuard />
      {/* The principal's assistant answers with school-wide fees, leave and
          payroll. An employee here through an office module does not get it:
          their own assistant is in the staff portal. */}
      {activeSchool?.role === "principal" && <ChatWidget
        title="Principal Assistant"
        ask={(q, cid) => api.assistantAsk({ question: q, persona: "principal", conversation_id: cid ?? undefined })}
        loadQuota={() => api.assistantQuota("principal")}
        submitLead={(lead) => api.assistantLead({ ...lead, persona: "principal" })}
        suggestions={["Today's attendance", "School headcounts", "Pending leave approvals"]}
      />}
    </div>
    </PageTitleProvider>
  );
}
