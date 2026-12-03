"use client";

import { Suspense, useCallback, useRef, useState } from "react";
import Link from "@principal/link";
import { useSearchParams } from "@principal/navigation";
import {
  ArrowLeft, Check, Copy, ExternalLink, FileText, Globe, Loader2, Monitor,
  Rocket, Smartphone,
} from "lucide-react";
import { type SitePage } from "@skolar/api";
import { Toast, useToast } from "@principal/components/actions";
import { ErrorState, Spinner } from "@principal/components/ui";
import { Assistant, type Agent } from "@principal/components/site/Assistant";
import { useSiteAgent } from "@principal/lib/site-agent";
import { takeBrief } from "@principal/lib/site-brief";
import {
  canvasUrl, previewUrl, usePreviewToken, useSitePages, useSiteSettings, useSiteUrl,
} from "@principal/lib/site";

/**
 * The website editor.
 *
 * Two things side by side: the assistant, and the page it is writing. Nothing
 * else — no inspector, no layer tree, no block palette, no drag-and-drop.
 *
 * That is not a simplification for its own sake; it follows from what a page
 * now is. A page used to be an ordered list of blocks, and the editor existed
 * to arrange them, which meant a whole apparatus for selecting, reordering and
 * filling in fields. A page is now a written HTML document, so there is nothing
 * to arrange: you change it by saying what you want changed, and you judge it
 * by looking at it. The frame on the right runs the real renderer against the
 * real draft, so what the principal approves is exactly what a parent will get.
 *
 * The frame is a preview, not a canvas — it is reloaded when the assistant
 * reports a write rather than being reached into. That also means the editor
 * has no unsaved state of its own: the assistant writes through the CMS API, so
 * there is nothing here to autosave and nothing to lose by closing the tab.
 */

export default function WebsiteEditorPage() {
  // useSearchParams needs a boundary above it, or the route fails to prerender.
  return (
    <Suspense fallback={<Spinner />}>
      <Editor />
    </Suspense>
  );
}

function Editor() {
  const params = useSearchParams();
  const [toast, , toastHref] = useToast();

  const settings = useSiteSettings();
  const pages = useSitePages();
  const preview = usePreviewToken();

  // The form from /website/new, if they came from it. Handed over in
  // sessionStorage rather than the query string — a page of answers and a list
  // of photographs does not belong in a URL — and consumed as it is read, so a
  // reload mid-build cannot start a school's whole website a second time.
  const [brief] = useState(takeBrief);

  // Two different questions, deliberately two pieces of state.
  //
  // `shown` is which page the toolbar names. `target` is which page the frame
  // has been *sent* to, and bumping its nonce is the only reliable way to
  // reload a cross-document iframe whose src has not changed — assigning to
  // contentWindow.location is same-origin here but races the load the canvas
  // proxy is already doing.
  //
  // They were one value, and that made every click inside the preview load the
  // page twice: the frame followed the link itself, `onLoad` wrote the landed
  // path back, the iframe's key changed, and React remounted it onto the page
  // it was already showing. Splitting them means a self-navigation updates the
  // picker and nothing else.
  const initialPath = params.get("page") ?? "";
  const [shown, setShown] = useState(initialPath);
  const [target, setTarget] = useState({ path: initialPath, nonce: 0 });
  const [device, setDevice] = useState<"desktop" | "phone">("desktop");

  const frameRef = useRef<HTMLIFrameElement>(null);

  /** Send the frame to a page, reloading it even if it is already there. */
  const goTo = useCallback((to: string) => {
    setShown(to);
    setTarget((t) => ({ path: to, nonce: t.nonce + 1 }));
  }, []);

  const list = pages.data ?? [];
  const current: SitePage | undefined =
    list.find((p) => p.path === shown) ?? list.find((p) => p.is_home) ?? list[0];

  /**
   * The assistant has written something.
   *
   * If it wrote the page being shown, reload it. If it moved to another page,
   * follow — watching it work through a site is most of the reassurance during
   * a rebuild, and a frame stuck on the home page while it writes Admissions
   * looks like nothing is happening.
   */
  const onRefresh = useCallback((changed: string) => {
    goTo(changed);
    // The page list changes as pages are created, and the nav in the preview is
    // written from it.
    void pages.refetch();
  }, [goTo, pages]);

  // Opened here rather than inside the panel: the preview needs to know when a
  // rebuild is running so it can say so, and one owner is what keeps the two
  // halves of the screen from disagreeing about whether anything is happening.
  const agent = useSiteAgent(onRefresh);
  const run = agent.importRun;
  const building = !!run && run.stage !== "finished";

  // Where the site lives once it is published. The editor used to publish and
  // say only "Website published ✓", which answers the wrong question: the
  // principal has just put their school on the internet and has no idea at what
  // address. The toast names it, and the pill in the toolbar keeps naming it
  // afterwards — a toast is gone in under three seconds, and an address you
  // cannot read twice is an address you cannot give to a parent.
  const liveUrl = useSiteUrl();
  const liveHost = liveUrl.replace(/^https?:\/\//, "").replace(/\/$/, "");
  const live = settings.data?.status === "published";
  const [copied, setCopied] = useState(false);

  const copyLiveUrl = useCallback(async () => {
    try {
      await navigator.clipboard.writeText(liveUrl);
      setCopied(true);
      setTimeout(() => setCopied(false), 1600);
    } catch {
      // Clipboard access is refused on an insecure origin and in some embedded
      // browsers. The address is on screen either way, so this is a convenience
      // failing, not the feature failing — say nothing and let them select it.
    }
  }, [liveUrl]);


  if (settings.isLoading || pages.isLoading || preview.isLoading) return <Spinner />;
  if (settings.error) return <ErrorState message={(settings.error as Error).message} />;
  if (pages.error) return <ErrorState message={(pages.error as Error).message} />;

  // Built from `target`, not from `current`: the frame goes where it was sent.
  // Reading it off the picker is what made a self-navigation bounce the frame
  // back to the page the toolbar happened to be naming.
  const src = canvasUrl(preview.data?.token, target.path);

  return (
    <div className="fixed inset-0 z-[60] flex flex-col bg-slate-50">
      {/* ── toolbar ── */}
      <header className="flex h-14 shrink-0 items-center gap-3 border-b border-slate-200 bg-white px-3">
        <Link
          href="/website"
          className="flex items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-sm font-semibold text-slate-600 transition hover:bg-slate-100 hover:text-slate-900"
        >
          <ArrowLeft className="h-4 w-4" /> Website
        </Link>

        <label className="sr-only" htmlFor="page-picker">Page</label>
        <select
          id="page-picker"
          value={current?.path ?? ""}
          onChange={(e) => goTo(e.target.value)}
          className="h-9 max-w-[16rem] rounded-xl border border-slate-200 bg-white px-2.5 text-sm font-semibold text-slate-900 outline-none focus:border-brand-500"
        >
          {list.map((p) => (
            <option key={p.id} value={p.path}>
              {p.title} {p.is_home ? "· /" : `· /${p.path}`}
            </option>
          ))}
          {list.length === 0 && <option value="">No pages yet</option>}
        </select>

        <span className="hidden items-center gap-1.5 text-xs text-slate-400 lg:flex">
          <FileText className="h-3.5 w-3.5" />
          {list.length} page{list.length === 1 ? "" : "s"}
        </span>

        <div className="ml-auto flex items-center gap-1.5">
          <div className="mr-1 flex gap-0.5 rounded-xl bg-slate-100 p-1">
            <button
              onClick={() => setDevice("desktop")}
              aria-pressed={device === "desktop"}
              title="Desktop"
              className={tab(device === "desktop")}
            >
              <Monitor className="h-4 w-4" />
            </button>
            <button
              onClick={() => setDevice("phone")}
              aria-pressed={device === "phone"}
              title="Phone — how most parents will open this"
              className={tab(device === "phone")}
            >
              <Smartphone className="h-4 w-4" />
            </button>
          </div>

          <a
            href={previewUrl(preview.data?.token, { path: current?.path })}
            target="_blank"
            rel="noreferrer"
            title="Open the draft in a new tab"
            className="grid h-9 w-9 place-items-center rounded-lg text-slate-500 transition hover:bg-slate-100 hover:text-slate-900"
          >
            <ExternalLink className="h-4 w-4" />
          </a>

          {/* The address, once there is one. Deliberately persistent rather
              than only a toast: this is the thing the principal came here to
              get, and they will want it again tomorrow to put on a letterhead. */}
          {live && (
            <div className="ml-1 hidden items-center gap-1 rounded-lg border border-emerald-200 bg-emerald-50 pl-2.5 pr-1 md:inline-flex">
              <Globe className="h-3.5 w-3.5 shrink-0 text-emerald-700" />
              <a
                href={liveUrl}
                target="_blank"
                rel="noreferrer"
                title={`Open ${liveUrl}`}
                className="max-w-[15rem] truncate py-1.5 text-xs font-medium text-emerald-800 hover:underline"
              >
                {liveHost}
              </a>
              <button
                onClick={copyLiveUrl}
                title="Copy the website address"
                className="grid h-7 w-7 place-items-center rounded-md text-emerald-700 transition hover:bg-emerald-100"
              >
                {copied ? <Check className="h-3.5 w-3.5" /> : <Copy className="h-3.5 w-3.5" />}
              </button>
            </div>
          )}

          {/* Publishing happens in one place, the Website overview, where the
              preview sits beside it (Principal BUG-155). */}
          <Link
            href="/website"
            aria-disabled={building}
            title={building ? "Wait for the rebuild to finish" : "Preview and publish on the Website overview"}
            className={`ml-1 inline-flex h-10 items-center gap-2 rounded-xl bg-brand-600 px-4 text-sm font-semibold text-white shadow-sm transition hover:bg-brand-700 ${building ? "pointer-events-none opacity-60" : ""}`}
          >
            <Rocket className="h-4 w-4" />
            Review and publish
          </Link>
        </div>
      </header>

      {/* A site with no pages has nothing to show: say how to start instead of
          a blank frame (Principal BUG-138). */}
      {list.length === 0 && !building && (
        <div className="flex flex-wrap items-center gap-3 border-b border-amber-200 bg-amber-50 px-4 py-2.5 text-sm text-amber-900" data-testid="no-pages-guide">
          <FileText className="h-4 w-4 shrink-0" />
          <span>Your website has no pages yet. Ask the assistant on the left to build them, or add one yourself.</span>
          <Link href="/website/pages" className="ml-auto rounded-lg bg-white px-3 py-1.5 text-xs font-semibold text-amber-900 ring-1 ring-amber-200 hover:bg-amber-100">Add a page</Link>
        </div>
      )}

      <div className="flex min-h-0 flex-1">
        {/* ── the assistant ── */}
        <aside className="flex w-[22rem] shrink-0 flex-col border-r border-slate-200 bg-white">
          <Assistant agent={agent} brief={brief} currentPath={current?.path ?? ""} />
        </aside>

        {/* ── the page ── */}
        <main className="min-w-0 flex-1 overflow-auto bg-slate-100 p-3">
          <div
            className={`mx-auto h-full overflow-hidden rounded-xl border border-slate-200 bg-white shadow-sm transition-[max-width] ${
              device === "phone" ? "max-w-[420px]" : "max-w-none"
            }`}
          >
            {src && current ? (
              <div className="relative h-full w-full">
                <iframe
                  key={`${target.path}:${target.nonce}`}
                  ref={frameRef}
                  src={src}
                  title="Website preview"
                  className="h-full w-full border-0"
                  // Clicking a link inside the preview navigates the frame, and
                  // the toolbar would otherwise still name the page they came
                  // from. Same-origin (the /site-canvas proxy), so the frame's
                  // own address is readable — wrapped anyway, because a frame
                  // mid-navigation can throw on access.
                  onLoad={() => {
                    try {
                      const at = frameRef.current?.contentWindow?.location.pathname;
                      if (!at) return;
                      const landed = at.replace(/^\/site-canvas\/?/, "").replace(/\/$/, "");
                      // Only the picker follows. Sending the frame anywhere
                      // from here would reload the page it just finished.
                      setShown((was) => (landed === was ? was : landed));
                    } catch {
                      /* cross-origin or still loading: the picker just stays put */
                    }
                  }}
                />
                {building && <BuildingCover run={run} busy={agent.busy} />}
              </div>
            ) : (
              <div className="grid h-full place-items-center px-8 text-center">
                <div>
                  <p className="font-semibold text-slate-700">Nothing here yet</p>
                  <p className="mt-1 max-w-sm text-sm text-slate-500">
                    Ask the assistant for a page, or tell it about your school
                    and it will write the whole site — it appears here as it is
                    written.
                  </p>
                </div>
              </div>
            )}
          </div>
        </main>
      </div>

      <Toast message={toast} href={toastHref} />
    </div>
  );
}

/**
 * "This is still being built."
 *
 * A rebuild writes one page at a time and takes ten to twenty minutes, so for
 * most of that the frame underneath shows a page that is real but not finished
 * — a home page with no About link yet, a section half written. Without this,
 * a principal watching it reads that as the result. The cover says which page
 * is being written right now and how far through the site it is, and it is
 * translucent on purpose: seeing the page appear underneath is the reassurance.
 */
function BuildingCover({
  run,
  busy,
}: {
  run: NonNullable<Agent["importRun"]>;
  busy: boolean;
}) {
  const pct = run.total ? Math.round((run.done / run.total) * 100) : 0;
  return (
    <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-end bg-gradient-to-t from-slate-900/70 via-slate-900/10 to-transparent p-5">
      <div className="pointer-events-auto w-full max-w-md rounded-2xl bg-white/95 p-4 shadow-xl ring-1 ring-slate-900/5 backdrop-blur">
        <div className="flex items-center gap-2.5">
          <Loader2 className="h-4 w-4 shrink-0 animate-spin text-brand-600" />
          <div className="min-w-0 flex-1">
            <p className="truncate text-sm font-bold text-slate-900">
              Building your website…
            </p>
            <p className="truncate text-xs text-slate-500">
              {run.current
                ? run.stage === "page"
                  ? `Writing ${run.current}`
                  : run.current
                : busy
                  ? "Working"
                  : "Starting"}
              {run.total ? ` · page ${Math.min(run.done + 1, run.total)} of ${run.total}` : ""}
            </p>
          </div>
        </div>
        <div className="mt-3 h-1 overflow-hidden rounded-full bg-slate-200">
          <div
            className="h-full rounded-full bg-brand-600 transition-all duration-700"
            style={{ width: `${Math.max(pct, 4)}%` }}
          />
        </div>
        <p className="mt-2 text-[11px] leading-relaxed text-slate-500">
          Pages appear here as they are written. You can close this tab and come
          back — the build carries on without you. Use Stop to end it and keep
          whatever is finished.
        </p>
      </div>
    </div>
  );
}

const tab = (on: boolean) =>
  `grid h-7 w-8 place-items-center rounded-lg transition ${
    on ? "bg-white text-slate-900 shadow-sm" : "text-slate-500 hover:text-slate-800"
  }`;
