"use client";

import { useEffect, useState } from "react";
import { usePathname, useRouter } from "@super-admin/navigation";
import { useQuery } from "@tanstack/react-query";
import { Loader2 } from "lucide-react";
import { ChatWidget } from "@skolar/ui";
import { api } from "@skolar/api";
import { useAuth } from "@super-admin/lib/auth";
import { Sidebar } from "@super-admin/components/shell/Sidebar";
import { Topbar } from "@super-admin/components/shell/Topbar";

export default function AppLayout({ children }: { children: React.ReactNode }) {
  const { status, activeSchool } = useAuth();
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
      {/* Chrome is marked so the print stylesheet can drop it — "Export as PDF"
          on Reports prints this page, and the sidebar and top bar over a report
          are not part of the report. */}
      <div data-print-hide>
        <Sidebar open={navOpen} onClose={() => setNavOpen(false)} />
      </div>
      <div className="lg:pl-64">
        <div data-print-hide>
          <Topbar onMenu={() => setNavOpen(true)} />
        </div>
        <MaintenanceBanner />
        <main className="w-full px-4 py-6 sm:px-6 sm:py-8 xl:px-10">{children}</main>
      </div>
      <div data-print-hide>
        {/*
          The assistant follows the scope you are in.
          
          At platform scope (the portal's default) it answers platform questions
          — tenants, plans, people, platform-wide collection — because that is
          what a super admin is looking at. It used to send persona "admin",
          which the backend answers only inside one school, so every question
          asked from the default state failed with "No active school context"
          and both shipped suggestion chips were school-level questions that
          could never work there.
        */}
        <ChatWidget
          key={activeSchool?.school_id ?? "platform"}
          title={activeSchool ? `Assistant · ${activeSchool.school_name}` : "Platform Assistant"}
          greeting={
            activeSchool
              ? `Ask me about ${activeSchool.school_name} — headcounts, attendance, fees and rosters.`
              : "Ask me about the platform — tenants, plans, people and collection across every school. Pick a school in the top bar to ask about one school's own data."
          }
          ask={(q, cid) =>
            api.assistantAsk({
              question: q,
              persona: activeSchool ? "admin" : "platform",
              conversation_id: cid ?? undefined,
            })
          }
          loadQuota={() => api.assistantQuota("admin")}
  submitLead={(lead) => api.assistantLead({ ...lead, persona: "admin" })}
          suggestions={
            activeSchool
              ? ["School headcounts", "Attendance summary"]
              : ["How many tenants are on the platform?", "What is the plan mix?", "Platform-wide fee collection"]
          }
        />
      </div>
    </div>
  );
}

/**
 * Tell the operator the platform is in a declared maintenance window.
 *
 * Maintenance mode used to record an intention and nothing more — no portal
 * read it, so switching it on took nothing offline. The backend now refuses
 * ordinary API traffic while it is on; this says so here, since a super admin is
 * deliberately still let through and would otherwise have no idea the rest of
 * the platform is dark.
 */
function MaintenanceBanner() {
  const { data } = useQuery({
    queryKey: ["maintenance"],
    queryFn: () => api.maintenanceState(),
    refetchInterval: 60_000,
    retry: false,
  });
  if (!data?.enabled) return null;
  return (
    <div data-print-hide className="border-b border-amber-200 bg-amber-50 px-4 py-2.5 text-sm text-amber-900 sm:px-6 xl:px-10">
      <b>Maintenance mode is on.</b>{" "}
      {data.banner ?? "Every portal except this one is returning a maintenance response."}{" "}
      Turn it off under <span className="font-semibold">System Settings → Maintenance Mode</span>.
    </div>
  );
}
