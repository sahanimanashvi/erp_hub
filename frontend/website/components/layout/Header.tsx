"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { AnimatePresence, motion } from "framer-motion";
import { ArrowRight, ChevronDown, Menu, X } from "lucide-react";
import { cn } from "@skolar/ui";
import { modules, moduleCategories, moduleCategoryMeta, nav, site } from "@/lib/site";
import { productPages } from "@/lib/products-v3";
import { featureHref } from "@/lib/features";
import { DemoButton } from "@/components/DemoButton";

// One row, everywhere. This bar and the homepage's (components/site/SiteNav.tsx)
// read the same `nav` array and now apply the same two rules to it, so a reader
// who walks off the homepage onto /about or /products/erp sees the words they
// just left — Home, About Us, Our Mission, Products, AI Features, Solutions,
// Get the App — in the same order rather than a different, longer row.
//
// What the rules drop, and why none of it is lost:
//   Login            — the orange "Login Here" pill on the right IS that link.
//   Admissions,      — in the footer; they were crowding a row that already
//   Contact Us         wraps onto two lines below 1366px.
//   Demo,            — the homepage offers these as the two buttons beside the
//   Book a Demo        wordmark, not as words in the row; the footer carries
//                      them on every page.
//   Modules          — dropped from the homepage at the user's request; the
//                      page it points at is still linked as "AI Features".
// And "Features" is shown under the homepage's name for it, "AI Features",
// while "Get the App" goes to /apps, the page the homepage sends it to.
const hiddenFromNav = [
  "Login",
  "Admissions",
  "Contact Us",
  "Demo",
  "Book a Demo",
  "Modules",
];
const navLinks = nav
  .filter((n) => !hiddenFromNav.includes(n.label))
  .map((n) =>
    n.label === "Features"
      ? { label: "AI Features", href: n.href }
      : n.label === "Get the App"
        ? { label: "Get the App", href: "/apps" }
        : n,
  );

// Nav links carry a blue underline that grows in on hover and stays put on the
// section you are reading — the treatment the design gives "Home".
//
// The size, weight and colour are the homepage bar's, to the pixel: 15px
// regular in black, 18px from 1600 up, site-blue on hover. This row used to be
// 14px medium in slate-600, which read as a heavier, greyer, smaller nav than
// the one the reader had just been using.
const navLinkClass =
  "relative flex items-center gap-1 text-[15px] font-normal text-black transition-colors hover:text-site-blue " +
  "min-[1600px]:text-[18px] " +
  "after:absolute after:-bottom-1.5 after:left-0 after:h-[2px] after:w-full after:origin-left after:scale-x-0 " +
  "after:rounded-full after:bg-site-blue after:transition-transform after:duration-200 hover:after:scale-x-100";
const navLinkActive = "text-site-blue after:scale-x-100";

// Why min-[1360px] and not `lg` on the row below: the homepage bar switches to
// its phone menu at 1360, and this one carries the same seven links plus a
// wordmark and two buttons. Left at `lg` it had 1024px to lay all that out in
// and simply wrapped — "About Us", "Book a Demo" and "Get the App" each broke
// onto a second line, through every width from 1024 to about 1366.

// The bar's height, and the offset for anything hanging below it. These are
// the homepage bar's own numbers (components/site/SiteNav.tsx): the two bars
// are one bar as far as a reader is concerned, so this one must not be 4px
// shorter than the page they just came from. Class strings rather than a
// number because the height is now a breakpoint apart, which a style prop
// cannot say. Every page that clears this FIXED bar pads by the same two.
const HEADER_H = "h-[60px] lg:h-[72px]";
const BELOW_HEADER = "top-[60px] lg:top-[72px]";

// All K–12 features, grouped by category, for the Features mega-menu.
const moduleGroups = moduleCategories.map((cat) => ({
  cat,
  meta: moduleCategoryMeta[cat],
  items: modules.filter((m) => m.category === cat),
}));

export function Header() {
  const pathname = usePathname();
  const [scrolled, setScrolled] = useState(false);
  // The design underlines the link for the section being read — "Home" at the
  // top of the page. Off the home page the whole-page link (e.g. /demo) wins.
  const [activeSection, setActiveSection] = useState("/#home");
  const active = pathname === "/" ? activeSection : pathname;
  const [open, setOpen] = useState(false);
  const [featuresOpen, setFeaturesOpen] = useState(false);
  // The Products menu, the same five the homepage bar offers. Without it the
  // way to the other four products vanished the moment a reader left the
  // homepage — which is exactly when they are shopping between them.
  const [productsOpen, setProductsOpen] = useState(false);
  const productsTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const openProducts = () => {
    if (productsTimer.current) clearTimeout(productsTimer.current);
    setProductsOpen(true);
  };
  const closeProducts = () => {
    if (productsTimer.current) clearTimeout(productsTimer.current);
    productsTimer.current = setTimeout(() => setProductsOpen(false), 140);
  };
  const closeTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const openFeatures = () => {
    if (closeTimer.current) clearTimeout(closeTimer.current);
    setFeaturesOpen(true);
  };
  const closeFeatures = () => {
    if (closeTimer.current) clearTimeout(closeTimer.current);
    closeTimer.current = setTimeout(() => setFeaturesOpen(false), 120);
  };

  useEffect(() => {
    // Anchor links only; /demo and friends are matched by pathname instead.
    const ids = navLinks.filter((n) => n.href.startsWith("/#")).map((n) => n.href.slice(2));
    const onScroll = () => {
      setScrolled(window.scrollY > 8);
      // The last section whose top has cleared the header band is the one on
      // screen; falling through to ids[0] keeps "Home" lit at the very top.
      let current = ids[0];
      for (const id of ids) {
        const el = document.getElementById(id);
        if (el && el.getBoundingClientRect().top <= 100) current = id;
      }
      setActiveSection(`/#${current}`);
    };
    onScroll();
    window.addEventListener("scroll", onScroll, { passive: true });
    return () => window.removeEventListener("scroll", onScroll);
  }, []);

  return (
    <motion.header
      // Never server-render the navbar hidden: `initial={false}` paints it in
      // place, so it is there before a single byte of JS has run.
      initial={false}
      animate={{ y: 0, opacity: 1 }}
      transition={{ duration: 0.4 }}
      className={cn(
        // Poppins, like the homepage bar. The homepage opts in on its own
        // wrapper (components/site/HomePage.tsx); this bar is rendered by
        // Chrome, outside every page wrapper, so it was left in the body's
        // Plus Jakarta Sans — the same seven words set in a different face
        // depending on which page you were on.
        "fixed inset-x-0 top-0 z-50 font-[family-name:var(--font-poppins)] transition-all duration-300",
        scrolled ? "glass shadow-soft" : "bg-transparent",
      )}
    >
      {/* The homepage bar's container, to the pixel: centred, capped at
          max-w-site, padded px-4/8/12 — the frame every page's content sits
          in. This bar used to be full width on a px-6/10/16/20 scale of its
          own, so walking off the homepage onto /products/… or /about shifted
          the whole bar 28px outwards on a 1920 screen, and neither end lined
          up with the breadcrumb and hero directly below it. */}
      <div
        className={cn(
          "mx-auto flex max-w-site items-center justify-between gap-6 px-4 sm:px-8 lg:px-12",
          HEADER_H,
        )}
      >
        {/* The same lockup as the homepage bar, at the same sizes: a mark
            that shrank 44px → 40px and a wordmark that grew 1.45rem → 1.3rem
            on arrival read as a second, slightly different brand. */}
        <a href="/#home" className="flex flex-none items-center gap-2 whitespace-nowrap">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img
            src="/skolarbot-mark.png"
            alt="Skolar Bot"
            className="h-8 w-8 shrink-0 object-contain sm:h-9 sm:w-9 lg:h-[44px] lg:w-[44px]"
          />
          <span className="leading-tight">
            <span className="block text-[1.05rem] font-bold leading-none tracking-[-.01em] text-ink-900 sm:text-[1.2rem] lg:text-[1.45rem]">
              Skolar <span className="text-[#0c77f7]">Bot</span>
            </span>
            {/* The artboard sets the tagline in small tracked-out caps. */}
            <span className="mt-[3px] block text-[0.4rem] font-medium uppercase tracking-[0.08em] text-slate-500 sm:text-[0.42rem] sm:tracking-[0.1em] lg:text-[0.48rem] min-[1600px]:text-[0.52rem] min-[1600px]:tracking-[0.14em]">
              {site.tagline}
            </span>
          </span>
        </a>

        <nav className="hidden items-center gap-5 whitespace-nowrap min-[1360px]:flex min-[1600px]:gap-7">
          {navLinks.map((item) =>
            item.label === "Products" ? (
              <div
                key={item.label}
                className="relative"
                onMouseEnter={openProducts}
                onMouseLeave={closeProducts}
                onFocusCapture={openProducts}
                onBlurCapture={closeProducts}
              >
                <a
                  href={item.href}
                  aria-haspopup="true"
                  aria-expanded={productsOpen}
                  className={cn(navLinkClass, active === item.href && navLinkActive)}
                >
                  {item.label}
                  <ChevronDown
                    className={cn("h-3.5 w-3.5 transition-transform", productsOpen && "rotate-180")}
                  />
                </a>
                {productsOpen && (
                  <div className="absolute left-1/2 top-full z-50 w-[300px] -translate-x-1/2 pt-4">
                    <div className="overflow-hidden rounded-[16px] border border-black/[.07] bg-white p-2 shadow-[0_24px_60px_rgba(11,27,58,.18)]">
                      {productPages.map((p) => (
                        <Link
                          key={p.slug}
                          href={`/products/${p.slug}`}
                          onClick={() => setProductsOpen(false)}
                          className="flex items-start gap-3 rounded-[11px] px-3 py-2.5 transition-colors hover:bg-slate-50"
                        >
                          <span
                            className="mt-[2px] grid h-8 w-8 shrink-0 place-items-center rounded-[9px]"
                            style={{ background: p.tint, color: p.colour }}
                          >
                            <p.Icon className="h-4 w-4" strokeWidth={2.2} />
                          </span>
                          <span className="min-w-0">
                            <span className="block text-[14px] font-semibold text-ink-900">{p.name}</span>
                            <span className="block text-[12px] leading-[1.35] text-slate-500">{p.kicker}</span>
                          </span>
                        </Link>
                      ))}
                    </div>
                  </div>
                )}
              </div>
            ) : item.label === "AI Features" ? (
              <div
                key={item.label}
                className="relative"
                onMouseEnter={openFeatures}
                onMouseLeave={closeFeatures}
              >
                <a
                  href={item.href}
                  className={cn(navLinkClass, active === item.href && navLinkActive)}
                >
                  {item.label}
                  <ChevronDown
                    className={cn("h-3.5 w-3.5 transition-transform", featuresOpen && "rotate-180")}
                  />
                </a>
                <AnimatePresence>
                  {featuresOpen && (
                    <motion.div
                      /* The x: "-50%" is what centres the panel, and it has to
                         live here rather than in a `-translate-x-1/2` class.
                         Motion writes the whole `transform` inline to animate
                         `y`, which overrides any Tailwind translate utility on
                         the same element — so the class version left the panel's
                         left edge sitting on the viewport centre, running off
                         the right of the screen. Keeping x in the animated
                         states makes it part of the same composed transform. */
                      initial={{ opacity: 0, y: 8, x: "-50%" }}
                      animate={{ opacity: 1, y: 0, x: "-50%" }}
                      exit={{ opacity: 0, y: 8, x: "-50%" }}
                      transition={{ duration: 0.16 }}
                      /* Centred on the VIEWPORT, not on the Features link: an
                         880px panel centred on a trigger that sits right of
                         centre runs off the edge. The panel hangs from the
                         bottom of the fixed bar; pt-4 keeps the
                         invisible bridge that stops the menu closing as the
                         pointer travels from the link down to the panel. */
                      /* BELOW_HEADER is the bar's own height, so the panel
                         hangs directly below it at both of the bar's heights. */
                      className={cn("fixed left-1/2 z-50 pt-4", BELOW_HEADER)}
                    >
                      {/* 880px is the design width; the max-w caps it to the
                          viewport (less a 1.5rem gutter each side) so the panel
                          can never be wider than the screen it is centred in.
                          overflow-hidden keeps the columns inside the rounded
                          card rather than spilling into the page. */}
                      <div className="w-[880px] max-w-[calc(100vw-3rem)] overflow-hidden rounded-2xl border border-slate-100 bg-white shadow-xl">
                        <div className="flex items-center justify-between border-b border-slate-100 px-5 py-3">
                          <p className="text-[11px] font-semibold uppercase tracking-wide text-brand-500">
                            All features · K to 12
                          </p>
                          <a
                            href="/features"
                            onClick={() => setFeaturesOpen(false)}
                            className="inline-flex items-center gap-1 text-xs font-semibold text-brand-600 transition-colors hover:text-brand-700"
                          >
                            View all features <ArrowRight className="h-3.5 w-3.5" />
                          </a>
                        </div>
                      {/* The height cap and the columns must live on separate
                          elements. Both on one, a multi-column box that runs out
                          of height does NOT scroll down — it lays out further
                          columns to the RIGHT, so `overflow-y-auto` never fires
                          and the extra columns are clipped by the card. That hid
                          three whole categories at 1440px and five at 1024px
                          (Operations, HR, Reports…), unreachable by any scroll.
                          With the cap on this wrapper the inner box is free to
                          grow as tall as it needs, stays exactly 3 columns, and
                          the overflow it produces is vertical — which this
                          scrolls. */}
                      <div className="max-h-[70vh] overflow-y-auto">
                        <div className="p-5 [column-count:3] [column-gap:1.5rem]">
                          {moduleGroups.map((g) => (
                            <div key={g.cat} className="mb-5 break-inside-avoid">
                              <p className="mb-1.5 flex items-center gap-1.5 text-xs font-bold text-slate-800">
                                {g.meta && <g.meta.icon className="h-4 w-4 text-brand-500" />}
                                {g.cat}
                              </p>
                              <div className="space-y-0.5">
                                {g.items.map((m) => (
                                  <a
                                    key={m.title}
                                    href={featureHref(m.title)}
                                    onClick={() => setFeaturesOpen(false)}
                                    className="flex items-center gap-2 rounded-lg px-2 py-1.5 text-[13px] text-slate-600 transition-colors hover:bg-brand-50/70 hover:text-brand-700"
                                  >
                                    <m.icon className="h-3.5 w-3.5 shrink-0 text-slate-400" />
                                    {/* min-w-0: a flex child defaults to
                                        min-width:auto, so without it a long
                                        feature name pushes the row wider than
                                        its column instead of ellipsing. */}
                                    <span className="min-w-0 truncate">{m.title}</span>
                                  </a>
                                ))}
                              </div>
                            </div>
                          ))}
                          </div>
                        </div>
                      </div>
                    </motion.div>
                  )}
                </AnimatePresence>
              </div>
            ) : (
              <a
                key={item.label}
                href={item.href}
                className={cn(navLinkClass, active === item.href && navLinkActive)}
              >
                {item.label}
              </a>
            ),
          )}
        </nav>

        {/* Two actions, in the homepage's order: the outline "Live Demo", then
            the filled pill. "Demo" used to be a word in the row — it left the
            row when this bar took the homepage's seven links, and became this
            button rather than disappearing. The phone number the header once
            carried now lives in the hero's support strip, where the design
            puts it. */}
        <div className="hidden flex-none items-center gap-3 min-[1360px]:flex">
          <a
            href="/demo"
            className="inline-flex h-10 items-center whitespace-nowrap rounded-xl border border-brand-600/30 bg-brand-50 px-4 text-[13px] font-semibold text-ink-900 shadow-[0_6px_16px_rgba(29,111,232,.12)] transition-colors hover:border-brand-600 hover:text-brand-700"
          >
            Live Demo
          </a>
          {/* Spec: "Login Here", Poppins SemiBold, #FFFFFF, tracking 0. Sized
              down from the default pill so it sits inside the slim header band.
              href, explicitly: DemoButton defaults to /demo, so the one control
              in the header that says "Login" was the one that sent a paying
              school into the sandbox. The nav's own "Demo" item, three inches
              to the left, is what the demo is for. */}
          <DemoButton
            href="/login"
            label="Login Here"
            className="[&_a]:h-10 [&_a]:rounded-xl [&_a]:px-5 [&_a]:text-[13px] [&_a]:tracking-normal"
          />
        </div>

        <button
          className="grid h-10 w-10 place-items-center rounded-xl text-slate-700 min-[1360px]:hidden"
          onClick={() => setOpen((v) => !v)}
          aria-label="Toggle menu"
        >
          {open ? <X className="h-6 w-6" /> : <Menu className="h-6 w-6" />}
        </button>
      </div>

      {open && (
        <motion.div
          initial={{ opacity: 0, height: 0 }}
          animate={{ opacity: 1, height: "auto" }}
          className="glass border-t border-white/60 min-[1360px]:hidden"
        >
          <div className="mx-auto flex max-w-site flex-col gap-1 px-4 py-4 sm:px-8 lg:px-12">
            <DemoButton block href="/login" label="Login Here" className="mb-2" />
            {navLinks.map((item) => (
              <a
                key={item.label}
                href={item.href}
                onClick={() => setOpen(false)}
                className="rounded-lg px-3 py-2.5 text-sm font-medium text-slate-700 hover:bg-brand-50"
              >
                {item.label}
              </a>
            ))}
            {/* The row's two buttons do not fit here, and the phone menu is the
                only nav a phone has: the demo keeps a way in. */}
            <a
              href="/demo"
              onClick={() => setOpen(false)}
              className="rounded-lg px-3 py-2.5 text-sm font-semibold text-brand-700 hover:bg-brand-50"
            >
              Live Demo
            </a>
          </div>
        </motion.div>
      )}
    </motion.header>
  );
}
