"use client";

/**
 * School office, inside this portal: /staff/office/<page> shows the principal
 * portal's /app/<page> in a frame under this portal's menu and top bar
 * (lib/office-frame.ts). The principal portal, finding itself here, draws only
 * the page.
 *
 * The frame opens once, with this session handed over through a one-time
 * same-origin key, and then stays: the office pages in the menu move it with a
 * message rather than reloading it, and the pages it opens itself come back as
 * messages so this address (and the menu) follow.
 */
import { useEffect, useRef, useState } from "react";
import { Loader2 } from "lucide-react";
import { getAccessToken } from "@skolar/api";
import { stashLoginAs } from "@skolar/ui";
import { usePathname } from "@staff/navigation";
import { useAuth } from "@staff/lib/auth";
import {
  OFFICE_BASE,
  OFFICE_GO_MSG,
  OFFICE_PATH_MSG,
  PRINCIPAL_BASE,
  isLocalPath,
  type OfficeMessage,
} from "@/lib/office-frame";

/** This portal's path for an office page: "/admissions" -> "/office/admissions". */
export function officeHref(page: string): string {
  return page === "/" ? "/office" : `/office${page}`;
}

/** The office page a path of this portal shows: "/office/admissions" -> "/admissions". */
function officePage(pathname: string): string {
  const rest = pathname.replace(/^\/office(?=\/|$)/, "");
  // Bare /office: the principal portal sends an employee from its dashboard to
  // the first page of their first module (OfficeGuard).
  return rest || "/dashboard";
}

export function OfficeFrame() {
  const pathname = usePathname();
  const { user, activeSchool, impersonator } = useAuth();
  const frame = useRef<HTMLIFrameElement>(null);
  const [src, setSrc] = useState<string | null>(null);
  const [height, setHeight] = useState<string>("100dvh");
  // The page the menu last asked for, and the page the frame last said it is on
  // (null until it has said anything).
  const wanted = useRef(officePage(pathname));
  const shown = useRef<string | null>(null);

  // Open the frame once, with this session handed over.
  useEffect(() => {
    const token = getAccessToken();
    const handoff =
      token && user && activeSchool ? stashLoginAs({ token, refresh: "", user, school: activeSchool, impersonator }) : "";
    setSrc(`${PRINCIPAL_BASE}${wanted.current}${window.location.search}${handoff}`);
    // Once: a new session would reload the frame and lose the page's work.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  function go(page: string) {
    const msg: OfficeMessage = { type: OFFICE_GO_MSG, path: page };
    frame.current?.contentWindow?.postMessage(msg, window.location.origin);
  }

  // The menu opened another office page: move the frame there.
  useEffect(() => {
    const page = officePage(pathname);
    wanted.current = page;
    if (shown.current !== null && shown.current !== page) go(page);
  }, [pathname]);

  // The frame moved (a link, a button, its own redirect): follow it here, with
  // replaceState so Back steps through the frame's own history, not twice.
  useEffect(() => {
    function onMessage(e: MessageEvent) {
      if (e.source !== frame.current?.contentWindow || e.origin !== window.location.origin) return;
      const data = e.data as Partial<OfficeMessage> | null;
      if (data?.type !== OFFICE_PATH_MSG || !isLocalPath(data.path)) return;
      const page = data.path.split(/[?#]/)[0] ?? data.path;
      const first = shown.current === null;
      shown.current = page;
      // A menu click while the frame was still loading: go there now.
      if (first && page !== wanted.current) {
        go(wanted.current);
        return;
      }
      wanted.current = page;
      const next = `${OFFICE_BASE}${data.path === "/" ? "" : data.path}`;
      if (`${window.location.pathname}${window.location.search}` !== next) window.history.replaceState(null, "", next);
    }
    window.addEventListener("message", onMessage);
    return () => window.removeEventListener("message", onMessage);
  }, []);

  // The frame fills the window below the top bar; the page scrolls inside it.
  useEffect(() => {
    const el = frame.current;
    if (!el) return;
    const fit = () => setHeight(`calc(100dvh - ${Math.max(0, el.getBoundingClientRect().top + window.scrollY)}px)`);
    fit();
    window.addEventListener("resize", fit);
    // The banners above the top bar (demo, "Log in as") can come and go.
    const bar = document.querySelector("[data-app-content] > [data-app-chrome]");
    const ro = bar ? new ResizeObserver(fit) : null;
    if (bar) ro?.observe(bar);
    return () => {
      window.removeEventListener("resize", fit);
      ro?.disconnect();
    };
  }, [src]);

  if (!src) {
    return (
      <div className="grid min-h-[50vh] place-items-center">
        <Loader2 className="h-7 w-7 animate-spin text-brand-600" />
      </div>
    );
  }
  return (
    <iframe
      ref={frame}
      src={src}
      title="School office"
      data-testid="office-frame"
      className="block w-full border-0 bg-slate-50"
      style={{ height }}
    />
  );
}
