"use client";

/**
 * This portal inside the staff portal's School office frame (lib/office-frame.ts).
 *
 * The staff portal draws the menu and the top bar, so here there is only the
 * page: its title, the page itself and the guards every page has. No sidebar,
 * top bar, demo banner or Principal Assistant - the employee has their own in
 * the staff portal around this frame.
 *
 * It keeps the staff portal told where it is (so the address and the menu
 * follow) and goes where the staff menu says.
 */
import { useEffect, type ReactNode } from "react";
import { usePathname, useRouter } from "@principal/navigation";
import { useAuth } from "@principal/lib/auth";
import { OfficeGuard } from "@principal/lib/office-access";
import { PlanGuard } from "@principal/lib/plan-modules";
import { PageTitleProvider, useCurrentPageTitle } from "@principal/components/shell/PageTitle";
import { PrintFooterBlock, PrintLetterhead } from "@principal/components/shell/PrintLetterhead";
import { BackendStatus } from "@principal/components/shell/BackendStatus";
import { LoadingBar } from "@principal/components/shell/LoadingBar";
import { ModalKeyboard } from "@principal/components/shell/ModalKeyboard";
import { WheelGuard } from "@principal/components/shell/WheelGuard";
import { OFFICE_GO_MSG, OFFICE_PATH_MSG, isLocalPath, type OfficeMessage } from "@/lib/office-frame";

export function OfficeFramePage({ children }: { children: ReactNode }) {
  const { status } = useAuth();
  const pathname = usePathname();
  const router = useRouter();

  // Tell the staff portal where this frame is. On every page, including one a
  // link inside a page opened, so a reload there comes back to the same page.
  useEffect(() => {
    const msg: OfficeMessage = { type: OFFICE_PATH_MSG, path: `${pathname}${window.location.search}` };
    window.parent.postMessage(msg, window.location.origin);
  }, [pathname]);

  // Go where the staff menu sends this frame, without reloading it.
  useEffect(() => {
    function onMessage(e: MessageEvent) {
      if (e.source !== window.parent || e.origin !== window.location.origin) return;
      const data = e.data as Partial<OfficeMessage> | null;
      if (data?.type !== OFFICE_GO_MSG || !isLocalPath(data.path)) return;
      router.replace(data.path);
    }
    window.addEventListener("message", onMessage);
    return () => window.removeEventListener("message", onMessage);
  }, [router]);

  if (status !== "authenticated") {
    // The staff portal hands its session over each time it opens this frame;
    // getting here means that hand-over was refused or has since run out.
    return (
      <div className="mx-auto mt-16 max-w-md rounded-2xl border border-slate-100 bg-white p-8 text-center shadow-sm">
        <p className="text-lg font-bold text-ink-900">This page could not open</p>
        <p className="mt-2 text-sm text-slate-500">Your sign-in for the school office has ended. Open it again from the menu.</p>
        <button
          type="button"
          onClick={() => window.parent.location.reload()}
          className="mt-5 rounded-xl bg-brand-600 px-4 py-2 text-sm font-semibold text-white hover:bg-brand-700"
        >
          Open again
        </button>
      </div>
    );
  }

  return (
    <PageTitleProvider>
      <div className="min-h-screen bg-slate-50">
        <LoadingBar />
        <main className="w-full px-4 py-6 sm:px-6 sm:py-8 xl:px-10">
          <PrintLetterhead />
          <FrameTitle />
          <BackendStatus />
          <PlanGuard>
            <OfficeGuard>{children}</OfficeGuard>
          </PlanGuard>
          <PrintFooterBlock />
        </main>
      </div>
      <ModalKeyboard />
      <WheelGuard />
    </PageTitleProvider>
  );
}

/** The page's title, which the principal portal shows in its top bar. */
function FrameTitle() {
  const title = useCurrentPageTitle();
  if (!title) return null;
  return <h1 className="mb-6 font-display text-2xl font-bold text-ink-900 sm:text-3xl print:hidden">{title}</h1>;
}

