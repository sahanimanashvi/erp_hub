"use client";

/**
 * Skolar AI — the separate teacher AI app (Skolar-Ai/teacher), full screen.
 *
 * Opened from the top bar's AI button. A fixed overlay covers the ERP shell so
 * the teacher sees only Skolar AI, with one bar along the bottom to get back.
 * The ERP access token goes to the app as `#sso=…` (the fragment: never sent to
 * a server or written to a log); it exchanges that for its
 * own session (POST /auth/erp-sso) and strips it from its URL, so the teacher
 * lands signed in. `embed=1` hides the app's own "Back to ERP" link, since
 * this bar has one.
 *
 * The ERP's own AI pages (/ai: assistant, quiz builder, assignments, marking)
 * are unchanged and still in the sidebar.
 *
 * The app's Attendance and Homework screens call this ERP's API as the
 * teacher. An access token lasts 15 minutes, so the one in `#sso=` cannot
 * carry them: the frame asks for the current one by postMessage and this page
 * answers with it, renewed first when it is stale, plus where the API is.
 */

import Link from "@staff/link";
import { useEffect, useRef } from "react";
import { useQuery } from "@tanstack/react-query";
import { api, getAccessToken, isTokenStale } from "@skolar/api";
import { ArrowLeft, Loader2, Sparkles } from "lucide-react";

// Set per environment. Unset on a server, the app is where nginx serves it on
// this portal's own host (infra/nginx: staff.<domain>/teacher-ai/); locally it
// is the Vite server on :5178.
function aiUrl(): string {
  const configured = process.env.NEXT_PUBLIC_TEACHER_AI_URL;
  if (configured) return configured;
  const host = window.location.hostname;
  return host === "localhost" || host === "127.0.0.1" ? "http://localhost:5178" : `${window.location.origin}/teacher-ai/`;
}

// Where this portal's API is, as an absolute URL the frame can call. Empty
// NEXT_PUBLIC_API_URL means this portal's own origin (behind nginx).
function apiBase(): string {
  const configured = process.env.NEXT_PUBLIC_API_URL ?? "http://localhost:8000";
  return configured || window.location.origin;
}

export default function SkolarAiPage() {
  // Once api.me() resolves the auth bootstrap has set the in-memory access
  // token, so getAccessToken() is populated for the handoff.
  const meQ = useQuery({ queryKey: ["me"], queryFn: () => api.me() });
  const frame = useRef<HTMLIFrameElement>(null);

  // Answer only the app in this page's own frame, and only at its origin.
  useEffect(() => {
    const appOrigin = new URL(aiUrl(), window.location.href).origin;
    async function onMessage(e: MessageEvent) {
      const d = e.data as { type?: string; id?: string; force?: boolean } | null;
      if (d?.type !== "skolar:erp-token-request" || typeof d.id !== "string") return;
      if (e.origin !== appOrigin || e.source !== frame.current?.contentWindow) return;
      let token = getAccessToken();
      // A call with a lapsed token renews it (the session's 401 handler), so a
      // stale token, or one the app was just refused with, is replaced first.
      if (!token || d.force || isTokenStale(token)) {
        await api.me().catch(() => undefined);
        token = getAccessToken();
      }
      frame.current?.contentWindow?.postMessage(
        { type: "skolar:erp-token", id: d.id, token, apiBase: apiBase() },
        appOrigin,
      );
    }
    window.addEventListener("message", onMessage);
    return () => window.removeEventListener("message", onMessage);
  }, []);

  const src = () => {
    const hand = new URLSearchParams();
    const token = getAccessToken();
    if (token) hand.set("sso", token);
    if (meQ.data?.full_name) hand.set("name", meQ.data.full_name);
    if (meQ.data?.email) hand.set("email", meQ.data.email);
    return `${aiUrl()}?embed=1${token ? `#${hand.toString()}` : ""}`;
  };

  return (
    <div className="fixed inset-0 z-[100] flex flex-col bg-white">
      {meQ.isLoading ? (
        <div className="flex min-h-0 flex-1 items-center justify-center text-slate-400">
          <Loader2 className="h-5 w-5 animate-spin" /> <span className="ml-2 text-sm">Opening Skolar AI…</span>
        </div>
      ) : meQ.isError ? (
        <div className="flex min-h-0 flex-1 items-center justify-center text-sm text-slate-500">
          Could not confirm your sign-in. Go back to the portal and try again.
        </div>
      ) : (
        <iframe
          ref={frame}
          src={src()}
          title="Skolar AI"
          allow="camera; microphone; clipboard-write; autoplay; fullscreen"
          className="min-h-0 flex-1 border-0"
        />
      )}
      {/* At the foot, not the top: the app inside keeps its own header. */}
      <div className="flex min-h-[48px] shrink-0 items-center gap-3 border-t border-slate-200 bg-white px-3 pb-[env(safe-area-inset-bottom)] sm:px-4">
        <Link
          href="/dashboard"
          className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-slate-200 px-3 text-sm font-semibold text-slate-700 transition hover:bg-slate-50"
        >
          <ArrowLeft className="h-4 w-4" /> Back to portal
        </Link>
        <span className="inline-flex items-center gap-1.5 text-sm font-semibold text-brand-700">
          <Sparkles className="h-4 w-4" /> Skolar AI
        </span>
      </div>
    </div>
  );
}
