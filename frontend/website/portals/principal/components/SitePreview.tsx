"use client";

import { useEffect, useRef, useState } from "react";
import { Loader2, RotateCw } from "lucide-react";

/**
 * A live render of the school's own site, scaled down to fit a panel.
 *
 * The renderer is embedded rather than screenshotted so a preview is never
 * stale, and it renders at a desktop width and is then scaled: squeezed into a
 * narrow panel directly, the site would serve its responsive mobile layout, and
 * a principal comparing pages or templates would be shown the wrong thing.
 */

export const FRAME_W = 1280;
export const FRAME_H = 900;

/**
 * How long a mounted frame may sit un-loaded before we call it stuck rather
 * than slow. Only reachable when the frame is on screen and has a src, so it
 * times nothing but a genuine failure: the renderer down, an expired preview
 * token, a network that dropped the request.
 */
const LOAD_TIMEOUT_MS = 15_000;

export function SitePreview({
  src,
  title,
  height,
  /** Fixed scale. Ignored when `fit` is set. */
  scale = 0.3,
  /** Scale to whatever width the panel happens to have. */
  fit = false,
  loading = false,
}: {
  src?: string;
  title: string;
  height: number;
  scale?: number;
  fit?: boolean;
  loading?: boolean;
}) {
  const box = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(0);
  // The frame's own load state, distinct from `loading` (which is the caller
  // still fetching a preview token). Without it the panel shows a blank white
  // rectangle between mounting the frame and the render arriving — which reads
  // as "this page is empty", the one thing a preview must never imply.
  const [loaded, setLoaded] = useState(false);
  // A frame that errored, or that never loaded inside LOAD_TIMEOUT_MS. Its own
  // state because the spinner cannot express it: an opaque overlay that never
  // resolves is indistinguishable from one that is merely slow, so a broken
  // preview used to look exactly like a loading one, forever.
  const [failed, setFailed] = useState(false);
  // Bumped by Retry. Part of the iframe's key so a retry genuinely remounts and
  // refetches, instead of React keeping the element that already failed.
  const [attempt, setAttempt] = useState(0);
  /**
   * Whether the panel has come near the viewport.
   *
   * Ours rather than the iframe's own `loading="lazy"`: the browser's heuristic
   * judges the element's LAYOUT box, and this frame's layout box is the full
   * 1280x900 render, pinned to the top-left of a container that is 260-520px
   * tall with `overflow: hidden`. What the browser measures is several times
   * the size of what is actually on screen, so its idea of "near the viewport"
   * and the principal's do not match. Observing the container — the box that is
   * really on the page, at its real size — is the only measurement that means
   * anything here.
   */
  const [inView, setInView] = useState(false);

  // A new src is a new render; the old one must not stay on screen while it
  // arrives, or switching pages briefly shows the previous page's content.
  useEffect(() => {
    setLoaded(false);
    setFailed(false);
  }, [src, attempt]);

  // Only measured when fitting. A panel in a three-column grid has no width
  // worth guessing — it depends on the viewport and on the other two columns.
  useEffect(() => {
    if (!fit) return;
    const el = box.current;
    if (!el) return;
    const ro = new ResizeObserver(([entry]) => {
      if (entry) setWidth(entry.contentRect.width);
    });
    ro.observe(el);
    setWidth(el.getBoundingClientRect().width);
    return () => ro.disconnect();
  }, [fit]);

  useEffect(() => {
    const el = box.current;
    if (!el) return;
    // No observer (jsdom, an old browser): load eagerly. Showing every preview
    // is a worse trade than showing none.
    if (typeof IntersectionObserver === "undefined") {
      setInView(true);
      return;
    }
    const io = new IntersectionObserver(
      (entries) => {
        if (!entries.some((e) => e.isIntersecting)) return;
        // One-way: a preview that has scrolled back off screen keeps its render
        // rather than tearing it down and paying for it again on the way back.
        setInView(true);
        io.disconnect();
      },
      // Start fetching just before the card arrives, so scrolling the gallery
      // lands on a drawn preview rather than a spinner.
      { rootMargin: "200px" },
    );
    io.observe(el);
    return () => io.disconnect();
  }, []);

  // Before the first measurement there is no honest scale to draw at, so the
  // frame waits rather than flashing at some default and jumping.
  const s = fit ? (width > 0 ? width / FRAME_W : null) : scale;
  const mounted = !loading && !!src && s !== null && inView;

  useEffect(() => {
    if (!mounted || loaded || failed) return;
    const t = setTimeout(() => setFailed(true), LOAD_TIMEOUT_MS);
    return () => clearTimeout(t);
  }, [mounted, loaded, failed, src, attempt]);

  return (
    <div
      ref={box}
      className="relative w-full overflow-hidden bg-slate-50"
      style={{ height }}
    >
      {mounted && !failed && (
        <iframe
          key={`${src}:${attempt}`}
          src={src}
          title={title}
          onLoad={() => setLoaded(true)}
          onError={() => setFailed(true)}
          // The preview is our own renderer, but it is a different origin, and
          // it is showing content a school typed. Sandboxing keeps a stray
          // script in that content from reaching the portal session.
          sandbox="allow-same-origin"
          // Inert: a click inside a preview must not navigate the frame to a
          // page the panel is not showing, and must not swallow the click that
          // was meant for the panel around it.
          className="pointer-events-none absolute left-0 top-0 origin-top-left border-0 transition-opacity duration-200"
          style={{
            width: FRAME_W,
            height: FRAME_H,
            transform: `scale(${s})`,
            opacity: loaded ? 1 : 0,
          }}
        />
      )}
      {failed ? (
        <div className="absolute inset-0 grid place-items-center gap-2 bg-slate-50 px-4 text-center">
          <div>
            <p className="text-xs text-slate-500">Preview didn’t load.</p>
            <button
              type="button"
              onClick={() => setAttempt((n) => n + 1)}
              className="mt-1.5 inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-2.5 py-1 text-xs font-medium text-slate-600 transition hover:bg-slate-50 hover:text-slate-900"
            >
              <RotateCw className="h-3 w-3" />
              Retry
            </button>
          </div>
        </div>
      ) : (
        !loaded && (
          <div className="absolute inset-0 grid place-items-center bg-slate-50 text-slate-300">
            <Loader2 className="h-6 w-6 animate-spin" />
          </div>
        )
      )}
    </div>
  );
}
