"use client";

/**
 * Shell for School Setup: signed in exactly as the portal is, with the portal's sidebar so every module stays a
 * click away, but no top bar: the setup's own header (progress, Exit setup) takes its place.
 */

import { useEffect, useState } from "react";
import { useRouter } from "@principal/navigation";
import { Loader2 } from "lucide-react";
import { useAuth } from "@principal/lib/auth";
import { ModalKeyboard } from "@principal/components/shell/ModalKeyboard";
import { Sidebar } from "@principal/components/shell/Sidebar";
import { NavControlsContext } from "@principal/components/shell/NavMenuButtons";

export default function SetupLayout({ children }: { children: React.ReactNode }) {
  const { status } = useAuth();
  const router = useRouter();
  // The same collapsed / expanded sidebar as the rest of the portal (AppLayout keeps it under the same key).
  const [navOpen, setNavOpen] = useState(false);
  const [navCollapsed, setNavCollapsed] = useState(false);
  // Full-screen dialogs open beside the sidebar, under the top bar (globals.css).
  useEffect(() => {
    document.documentElement.dataset.shell = navCollapsed ? "rail" : "open";
    return () => {
      delete document.documentElement.dataset.shell;
    };
  }, [navCollapsed]);
  useEffect(() => {
    try {
      setNavCollapsed(localStorage.getItem("skolar:nav-collapsed") === "1");
    } catch {}
  }, []);
  const toggleNavCollapsed = () =>
    setNavCollapsed((v) => {
      try {
        localStorage.setItem("skolar:nav-collapsed", v ? "0" : "1");
      } catch {}
      return !v;
    });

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
      <Sidebar open={navOpen} onClose={() => setNavOpen(false)} collapsed={navCollapsed} />
      {/* School Setup draws its own header; its menu button reaches the sidebar through this. */}
      <NavControlsContext.Provider value={{ openDrawer: () => setNavOpen(true), collapsed: navCollapsed, toggleCollapsed: toggleNavCollapsed }}>
        <div className={`min-w-0 overflow-x-clip ${navCollapsed ? "lg:pl-16" : "lg:pl-64"}`}>{children}</div>
      </NavControlsContext.Provider>
      <ModalKeyboard />
    </div>
  );
}
