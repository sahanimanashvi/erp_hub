"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { ChevronDown, Menu, X } from "lucide-react";
import { nav, site } from "@/lib/site";
import { productPages } from "@/lib/products-v3";

/**
 * Sticky white nav, per the "Skolar UI" handoff.
 *
 * Left: the real logo mark with the "Skolar Bot" wordmark (Bot in blue) and the
 * the brand strapline. Centre: four plain black links. Right: two
 * pills that read as two different asks — "Live Demo" is a pale-blue outlined
 * pill (open the product), "Book a Demo" is solid orange (talk to a person).
 *
 * Below 900px the links collapse into a sheet; "Book a Demo" stays visible,
 * because a phone visitor who wants a demo should not have to open a menu.
 *
 * The section links are bare hashes, and those sections live on /v2 only. This
 * nav also renders on /apps, where a bare "#products" scrolls nowhere and the
 * click looks broken — so off /v2 every hash is prefixed with the page that
 * actually has the section.
 */
// The site's own nav, minus the three the header has never shown. The list
// lives in lib/site.ts so the header, the footer and this bar cannot disagree
// about what the site has; this bar was carrying a hand-written three of them,
// so Home, About Us, Modules and Solutions had no link anywhere on the page
// although every one of those sections is on it.
//
// "Demo" and "Book a Demo" are the two buttons to the right, and "Features" is
// this bar's "AI Features", so they are dropped from the row rather than
// repeated in it.
// "Modules" is dropped from this bar at the user's request; the section it
// points at is still on the page and the footer still links to it.
// "Login" is to the right as well — see LOGIN below. It is not a thing to read
// about, it is the door a school that already pays for this walks through, so
// it sits with the other two asks rather than in the middle of the reading row.
const HIDDEN = ["Login", "Admissions", "Contact Us", "Demo", "Book a Demo", "Modules"];
const LINKS = nav
  .filter((n) => !HIDDEN.includes(n.label))
  // Relabelled, not reordered: this bar has always called the section "AI
  // Features", and its app link goes to /apps rather than the download page.
  .map((n) =>
    n.label === "Features"
      ? { label: "AI Features", href: n.href }
      : n.label === "Get the App"
        ? { label: "Get the App", href: "/apps" }
        : n,
  );

const HOME = "/";

// Where a school that already has an account goes. Taken from the site's own
// nav list rather than typed here, so this bar, the footer and the inner pages'
// "Login Here" cannot end up pointing at three different doors — this one spent
// a while pointing at /demo, which put a paying school in a sandbox.
const LOGIN = nav.find((n) => n.label === "Login")?.href ?? "/login";

export function SiteNav() {
  const [open, setOpen] = useState(false);
  const [atTop, setAtTop] = useState(true);
  // The Products menu. Opened by hover AND by focus, and held open for a beat
  // on the way out — a menu that closes the instant the pointer leaves the
  // word cannot be walked into.
  const [products, setProducts] = useState(false);
  const shut = useRef<ReturnType<typeof setTimeout> | null>(null);
  const openProducts = () => {
    if (shut.current) clearTimeout(shut.current);
    setProducts(true);
  };
  const closeProducts = () => {
    if (shut.current) clearTimeout(shut.current);
    shut.current = setTimeout(() => setProducts(false), 140);
  };
  const bar = useRef<HTMLElement>(null);
  const pathname = usePathname() ?? "";
  const onHome = pathname === HOME;
  const to = (href: string) => (onHome || !href.startsWith("#") ? href : `/${href}`);
  // Over the hero photograph: the homepage, before the page has moved.
  const over = onHome && atTop;

  const openRef = useRef(open);
  openRef.current = open;

  // Off the top of the page the bar lifts off it: the 1px hairline becomes a
  // real shadow. Scrolling down it slides away so it does not cover the
  // section being read; any scroll up brings it straight back. It never hides
  // near the top of the page or while the phone menu is open. Written as data
  // attributes rather than React state — the whole nav would otherwise
  // re-render on every scroll that changes them.
  //
  // A link to a section on this page (or arriving with one in the address)
  // lands that section flush with the top of the window, so the bar stays
  // away for that scroll even when it runs upward — otherwise it would sit
  // over the section's top.
  useEffect(() => {
    const el = bar.current;
    if (!el) return;
    let frame = 0;
    let lastY = window.scrollY;
    let holdUntil = 0;
    const hold = (ms: number) => {
      holdUntil = performance.now() + ms;
      if (window.scrollY > 120 || ms > 0) el.dataset.hidden = "true";
    };
    const paint = () => {
      frame = 0;
      const y = window.scrollY;
      el.dataset.scrolled = String(y > 8);
      // Only on the edge: this is a re-render, and a scroll that stays in one
      // state must not cost one per frame.
      setAtTop((was) => (was === y <= 8 ? was : y <= 8));
      if (performance.now() < holdUntil) {
        el.dataset.hidden = String(y > 120);
        lastY = y;
        return;
      }
      const dy = y - lastY;
      if (Math.abs(dy) > 6) {
        el.dataset.hidden = String(dy > 0 && y > 120 && !openRef.current);
        lastY = y;
      }
      if (y <= 120) el.dataset.hidden = "false";
    };
    const onScroll = () => {
      if (!frame) frame = requestAnimationFrame(paint);
    };
    const onClick = (e: MouseEvent) => {
      const a = (e.target as Element | null)?.closest?.("a");
      if (!a?.hash || a.hash === "#home") return;
      const url = new URL(a.href, window.location.href);
      if (url.pathname !== window.location.pathname) return;
      if (!document.getElementById(decodeURIComponent(a.hash.slice(1)))) return;
      hold(1600);
    };
    const hash = window.location.hash;
    if (hash && hash !== "#home") hold(1800);
    paint();
    window.addEventListener("scroll", onScroll, { passive: true });
    document.addEventListener("click", onClick, true);
    return () => {
      if (frame) cancelAnimationFrame(frame);
      window.removeEventListener("scroll", onScroll);
      document.removeEventListener("click", onClick, true);
    };
  }, []);

  return (
    // On the homepage the bar starts ON the hero photograph — transparent,
    // white type — and becomes the white bar as soon as the page moves, so it
    // is readable over whatever section is behind it. Every other page has no
    // photograph to sit on and is the white bar from the start.
    //
    // One boolean picks one class list. Written as competing Tailwind variants
    // on a single element, `bg-white/95` and `data-[over]:bg-transparent` are
    // the same specificity and the winner is whichever the generated stylesheet
    // happens to emit last — which was the white one, leaving white type on a
    // white bar.
    <nav
      ref={bar}
      className={`sb-nav sticky top-0 z-50 backdrop-blur-[12px] ${
        over
          ? "bg-transparent text-white shadow-none"
          : "bg-white/95 text-black shadow-[0_1px_0_rgba(11,27,58,.06)]"
      }`}
    >
      <div className="mx-auto flex h-[60px] max-w-site items-center justify-between gap-2 px-4 sm:px-8 lg:h-[72px] lg:px-12">
        <Link href="/" className="flex flex-none items-center gap-2 whitespace-nowrap">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img
            src="/skolarbot-mark.png"
            alt="Skolar Bot"
            className="h-8 w-8 shrink-0 object-contain sm:h-9 sm:w-9 lg:h-[44px] lg:w-[44px]"
          />
          <span className="leading-tight">
            <span className="block text-[1.05rem] font-bold leading-none tracking-[-.01em] text-current sm:text-[1.2rem] lg:text-[1.45rem]">
              Skolar <span className="text-site-blue">Bot</span>
            </span>
            {/* Tracking is tighter than the old strapline's: this line is six
                characters longer, and at .3em it grew the lockup enough to
                push the nav row. */}
            <span className="mt-[3px] block text-[0.4rem] font-medium uppercase tracking-[0.08em] text-current/80 sm:text-[0.42rem] sm:tracking-[0.1em] lg:text-[0.48rem] min-[1600px]:text-[0.52rem] min-[1600px]:tracking-[0.14em]">
              {site.tagline}
            </span>
          </span>
        </Link>

        {/* This row appears at 1440, not 1360, and its gaps open later.
            Every item is whitespace-nowrap, so a row given less width than its
            content needs neither wraps nor shrinks — it overflows to the right,
            underneath the group beside it. At 1360 these eight links needed
            659px of the 666px they had: seven pixels, which the Login link to
            the right has now spent, and "Get the App" ran into it. Measured
            (1360/1400/1440/1500/1600/1920), the row needs 1440 to hold its
            eight links, gap-4 from 1500 and gap-5 — with the larger type — from
            1600. Below 1440 the same links are one tap away in the menu. */}
        <div className="hidden min-w-0 items-center gap-3 whitespace-nowrap min-[1440px]:flex min-[1500px]:gap-4 min-[1600px]:gap-5">
                    {LINKS.map((l) =>
            l.label === "Products" ? (
              <div
                key={l.label}
                className="relative"
                onMouseEnter={openProducts}
                onMouseLeave={closeProducts}
                onFocusCapture={openProducts}
                onBlurCapture={closeProducts}
              >
                <Link
                  href={to(l.href)}
                  aria-haspopup="true"
                  aria-expanded={products}
                  className="inline-flex items-center gap-1 text-[15px] font-normal text-current transition-colors hover:text-site-blue min-[1600px]:text-[18px]"
                >
                  {l.label}
                  <ChevronDown
                    className={`h-4 w-4 transition-transform ${products ? "rotate-180" : ""}`}
                    strokeWidth={2.4}
                  />
                </Link>
                {products && (
                  // Bridged to the link by the padding, so the pointer never
                  // crosses a gap on the way down to the menu.
                  <div className="absolute left-1/2 top-full z-50 w-[300px] -translate-x-1/2 pt-3">
                    {/* The panel takes the bar's own treatment. Over the hero
                        the bar is dark glass with white type, and a white card
                        dropped out of it read as a sheet of paper stapled to
                        the photograph; off the top of the page, where the bar
                        is white, the panel is white too. Same `over` boolean
                        that picks the bar's colours, for the same reason. */}
                    <div
                      className={`overflow-hidden rounded-[16px] border p-2 backdrop-blur-xl ${
                        over
                          ? "border-white/15 bg-[#0E1A2F]/85 shadow-[0_30px_70px_rgba(0,0,0,.55)]"
                          : "border-black/[.07] bg-white shadow-[0_24px_60px_rgba(11,27,58,.18)]"
                      }`}
                    >
                      {productPages.map((p) => (
                        <Link
                          key={p.slug}
                          href={`/products/${p.slug}`}
                          onClick={() => setProducts(false)}
                          className={`flex items-start gap-3 rounded-[11px] px-3 py-2.5 transition-colors ${
                            over ? "hover:bg-white/10" : "hover:bg-slate-50"
                          }`}
                        >
                          <span
                            className="mt-[2px] grid h-8 w-8 shrink-0 place-items-center rounded-[9px]"
                            style={{ background: p.tint, color: p.colour }}
                          >
                            <p.Icon className="h-4 w-4" strokeWidth={2.2} />
                          </span>
                          <span className="min-w-0">
                            <span
                              className={`block text-[14px] font-semibold ${over ? "text-white" : "text-black"}`}
                            >
                              {p.name}
                            </span>
                            <span
                              className={`block text-[12px] leading-[1.35] ${over ? "text-white/60" : "text-slate-500"}`}
                            >
                              {p.kicker}
                            </span>
                          </span>
                        </Link>
                      ))}
                    </div>
                  </div>
                )}
              </div>
            ) : (
              <Link
                key={l.label}
                href={to(l.href)}
                className="text-[15px] font-normal text-current transition-colors hover:text-site-blue min-[1600px]:text-[18px]"
              >
                {l.label}
              </Link>
            ),
          )}
        </div>

        <div className="flex flex-none items-center gap-1 sm:gap-4">
          {/* Plain type, not a third pill: a principal, teacher or parent
              arriving at skolarbot.com is not being sold anything, they are
              trying to get in. The two pills stay the two asks; this reads as
              the utility action it is, and it is the only one of the three that
              a school which already pays for this will ever click.
              From sm up; on a phone the row has no space for it and it is the
              first entry in the menu sheet below. */}
          <Link
            href={LOGIN}
            className={`hidden whitespace-nowrap text-[15px] font-medium transition-colors sm:inline-flex xl:text-[18px] ${
              over ? "text-white hover:text-white/75" : "text-black hover:text-site-blue"
            }`}
          >
            Login
          </Link>
          <Link
            href="/demo"
            className={`hidden items-center whitespace-nowrap rounded-full border px-5 py-2 text-[15px] font-normal transition-colors sm:flex xl:px-9 xl:py-[11px] xl:text-[18px] ${
              over
                ? "border-white/40 bg-white/10 text-white hover:border-white"
                : "border-site-blue/30 bg-site-blue-tint text-black shadow-[0_6px_16px_rgba(29,111,232,.12)] hover:border-site-blue hover:text-site-blue"
            }`}
          >
            Live Demo
          </Link>
          <a
            href={to("#demo")}
            className="whitespace-nowrap rounded-full bg-[#FF5A00] px-3.5 py-2 text-[13px] font-medium text-white sm:px-4 shadow-[0_10px_22px_-8px_rgba(255,90,0,.7)] transition-transform duration-200 hover:scale-[1.04] sm:text-[15px] xl:px-7 xl:py-[11px] xl:text-[18px]"
          >
            Book a Demo
          </a>
          <button
            type="button"
            onClick={() => setOpen((v) => !v)}
            aria-label={open ? "Close menu" : "Open menu"}
            aria-expanded={open}
            className="grid h-9 w-9 place-items-center rounded-full text-current transition-colors hover:bg-site-blue-tint min-[1440px]:hidden"
          >
            {open ? <X className="h-5 w-5" /> : <Menu className="h-5 w-5" />}
          </button>
        </div>
      </div>

      {/* Dark over the hero, white once the bar is white — the same rule the
          Products panel follows, and for the same reason: a white sheet
          hanging off a transparent bar sits on the photograph rather than
          belonging to the bar. */}
      {open && (
        <div
          className={`border-t px-4 py-3 backdrop-blur-xl sm:px-8 min-[1440px]:hidden ${
            over ? "border-white/15 bg-[#0E1A2F]/90" : "border-black/[.06] bg-white"
          }`}
        >
          {/* First, and only where the bar itself has no room for it (below
              sm): on a phone this sheet is the only place a school user can
              find the way in, and it is what they opened the menu for. */}
          <Link
            href={LOGIN}
            onClick={() => setOpen(false)}
            className={`block rounded-xl px-3 py-3 text-[15px] font-medium sm:hidden ${
              over ? "text-white hover:bg-white/10" : "text-site-blue hover:bg-site-blue-tint"
            }`}
          >
            Login
          </Link>
          {LINKS.map((l) => (
            <Link
              key={l.label}
              href={to(l.href)}
              onClick={() => setOpen(false)}
              className={`block rounded-xl px-3 py-3 text-[15px] ${
                over ? "text-white hover:bg-white/10" : "text-black hover:bg-site-blue-tint"
              }`}
            >
              {l.label}
            </Link>
          ))}
          <Link
            href="/demo"
            onClick={() => setOpen(false)}
            className={`mt-1 block rounded-xl px-3 py-3 text-[15px] font-medium sm:hidden ${
              over ? "text-white hover:bg-white/10" : "text-site-blue hover:bg-site-blue-tint"
            }`}
          >
            Live Demo
          </Link>
        </div>
      )}
    </nav>
  );
}
