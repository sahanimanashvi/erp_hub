"use client";

import { useEffect, useState } from "react";
import { ExternalLink, FlaskConical } from "lucide-react";
import { AI_LAB_URL, portalUrl } from "./hub";

/**
 * Skolar AI Labs, the virtual STEM lab (ai-lab/ at the repo root), inside a
 * portal page.
 *
 * It is its own app, so the portal shows it in a frame rather than rebuilding
 * it, and opens it in the role of whoever is reading: `?role=` is read by the
 * lab on arrival. It has no sign-in of its own yet — every school sees the
 * lab's demo school.
 */

/** Where the lab runs locally (scripts/local-apps.sh, AI_LAB_PORT). */
export const AI_LAB_LOCAL_PORT = 3007;

/**
 * Is there a lab to show? Yes, since it went live at AI_LAB_URL — this stays a
 * function because every sidebar calls it, and because a deployment that wants
 * the lab hidden can still do it by shipping no address at all.
 */
export function aiLabOffered(configured: string): boolean {
  return Boolean(configured || AI_LAB_URL) || process.env.NODE_ENV === "development";
}

export function AiLabFrame({ configured, role }: {
  /** The portal's NEXT_PUBLIC_AI_LAB_URL. */
  configured: string;
  role: "student" | "teacher";
}) {
  // null until mounted: the local address depends on the browser's hostname.
  const [src, setSrc] = useState<string | null>(null);

  useEffect(() => {
    const base = portalUrl(configured || AI_LAB_URL, AI_LAB_LOCAL_PORT);
    setSrc(base ? `${base.replace(/\/$/, "")}/dashboard?role=${role}` : "");
  }, [configured, role]);

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-3">
          <span className="grid h-10 w-10 shrink-0 place-items-center rounded-xl bg-[#DDF8FC] text-[#0891B2]">
            <FlaskConical className="h-5 w-5" />
          </span>
          <div>
            <h1 className="text-xl font-bold text-slate-900">AI Lab</h1>
            <p className="text-sm text-slate-500">
              {role === "teacher"
                ? "Virtual STEM practicals: assign experiments, review and grade submissions."
                : "Virtual STEM practicals: run NCERT experiments, record observations and write the report."}
            </p>
          </div>
        </div>
        {src && (
          <a
            href={src}
            target="_blank"
            rel="noreferrer"
            className="inline-flex items-center gap-2 rounded-xl border border-slate-200 bg-white px-3.5 py-2 text-sm font-semibold text-slate-700 transition hover:border-slate-300 hover:bg-slate-50"
          >
            Open full screen <ExternalLink className="h-4 w-4" />
          </a>
        )}
      </div>

      {src === "" ? (
        <div className="rounded-2xl border border-slate-200 bg-white px-6 py-16 text-center">
          <p className="font-semibold text-slate-900">AI Lab isn&apos;t set up on this server yet</p>
          <p className="mt-1 text-sm text-slate-500">Ask Skolar to switch it on for your school.</p>
        </div>
      ) : (
        <div className="overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm">
          {src && (
            <iframe
              src={src}
              title="Skolar AI Lab"
              className="block h-[calc(100vh-12rem)] min-h-[560px] w-full"
              allow="clipboard-write; fullscreen"
            />
          )}
        </div>
      )}
    </div>
  );
}
