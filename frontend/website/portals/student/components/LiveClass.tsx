"use client";

/**
 * Live video classroom via Jitsi Meet (public server — no keys, no backend).
 * The room name is derived from the section id, so a student joins the SAME room
 * as their teacher and classmates. Rendered full-screen over the app.
 */

import { useEffect } from "react";
import { ExternalLink, X } from "lucide-react";

export function jitsiRoom(sectionId: string) {
  return `skolar-live-${sectionId}`;
}

export function jitsiUrl(room: string, displayName: string) {
  const params = [
    "config.prejoinPageEnabled=false",
    "config.disableDeepLinking=true",
    `userInfo.displayName=${encodeURIComponent(`"${displayName}"`)}`,
  ].join("&");
  return `https://meet.jit.si/${encodeURIComponent(room)}#${params}`;
}

export function LiveClass({
  room,
  title,
  displayName,
  onClose,
}: {
  room: string;
  title: string;
  displayName: string;
  onClose: () => void;
}) {
  const url = jitsiUrl(room, displayName);

  useEffect(() => {
    const prev = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => { document.body.style.overflow = prev; };
  }, []);

  return (
    <div className="fixed inset-0 z-50 flex flex-col bg-slate-900">
      <div className="flex items-center justify-between gap-3 bg-slate-950 px-4 py-2.5 text-white">
        <div className="min-w-0">
          <p className="flex items-center gap-2 text-sm font-semibold">
            <span aria-hidden className="h-2 w-2 shrink-0 rounded-full bg-red-500" />
            <span className="truncate">Live · {title}</span>
          </p>
          <p className="truncate text-xs text-slate-400">Room: {room}</p>
        </div>
        <div className="flex items-center gap-2">
          <a href={url} target="_blank" rel="noreferrer" className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-slate-700 px-3 text-xs font-semibold text-slate-200 transition hover:bg-slate-800">
            <ExternalLink className="h-3.5 w-3.5" /> Open in new tab
          </a>
          <button onClick={onClose} className="inline-flex h-9 items-center gap-1.5 rounded-lg bg-red-600 px-3 text-xs font-semibold text-white transition hover:bg-red-700">
            <X className="h-4 w-4" /> Leave
          </button>
        </div>
      </div>
      <iframe
        title={`Live class — ${title}`}
        src={url}
        allow="camera; microphone; fullscreen; display-capture; autoplay; clipboard-write"
        className="min-h-0 flex-1 border-0"
      />
    </div>
  );
}
