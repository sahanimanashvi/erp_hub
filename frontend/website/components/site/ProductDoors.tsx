"use client";

import Link from "next/link";
import { ArrowRight, CalendarDays } from "lucide-react";
import { portalUrl } from "@skolar/ui";
import { ERP_DEMO_PATH, demoFor, liveDemoFor, type DemoDoor } from "@/lib/product-demos";
import { productBySlug } from "@/lib/products-v3";
import { filmFor } from "@/lib/product-films";

/**
 * "Try it" for one product: a button per portal it actually has.
 *
 * portalUrl() is why this is a client component — on localhost it rewrites the
 * configured host to the local port, so the demo works on a laptop and on the
 * live site from the same code.
 *
 * A product with no portal yet (Labs) gets the booking button
 * instead. That is the honest answer and it is also the rule this repo already
 * keeps: wire a button up or do not draw it.
 */
/**
 * Which products' doors open a sign-in screen worth pre-filling.
 *
 * The Skolar AI apps ask for a parent's mobile and a one-time code, which a
 * visitor has no way to supply. ?demo=1 fills both in and leaves the screen
 * showing, waiting on one press — the sign-in is seen rather than skipped.
 *
 * Not the ERP's four portals: they already open pre-signed-in and take no such
 * parameter. Not the Kids app either; it has no sign-in to fill.
 */
const PREFILL = new Set(["master", "tutor"]);

function withDemo(href: string, on: boolean): string {
  if (!on || !href) return href;
  try {
    // A path ("/master", one origin) is parsed against a placeholder origin and
    // given back as a path, so it stays on whichever host the visitor is on.
    const relative = href.startsWith("/");
    const u = new URL(href, "http://relative.invalid");
    u.searchParams.set("demo", "1");
    return relative ? `${u.pathname}${u.search}${u.hash}` : u.toString();
  } catch {
    return href; // a malformed address: leave it as written
  }
}

/** Where a door goes: the local app on localhost, then the door's own path. */
const doorHref = (d: DemoDoor) => (d.localPort ? portalUrl(d.href, d.localPort) : d.href).replace(/\/$/, "") + (d.path ?? "");

/**
 * Products whose "Live Demo" opens the running app even though they have a
 * film to show.
 *
 * AI Labs is the one: it needs no account, it opens on a working experiment,
 * and pressing "Live Demo" there was asked for explicitly. Its film is still
 * on the page, in its own band with its own play button — the two are not in
 * competition, they just disagree about which that button means.
 */
const APP_OVER_FILM = new Set(["labs"]);

/**
 * The product page's "Live Demo".
 *
 * A product with a film shows the film: the band is right under the header, it
 * starts itself on arrival (ProductFilm watches for #film), and it is the
 * fastest honest answer to "what is this". The running app is still a click
 * away in the page's own "Try it" section, which is where somebody who wants
 * to press the buttons themselves is going anyway — except for the products in
 * APP_OVER_FILM, where that button opens the app itself.
 *
 * Without a film it goes straight to the product's demo sign-in: the ERP's is
 * the demo hub's portal picker, the rest open their app's sign-in, pre-filled
 * where it asks for a code (PREFILL). See liveDemoFor.
 */
export function LiveDemoLink({ slug, className }: { slug: string; className?: string }) {
  const live = liveDemoFor(slug);
  const href = filmFor(slug) && !APP_OVER_FILM.has(slug)
    ? "#film"
    : slug === "erp" ? ERP_DEMO_PATH : live ? withDemo(doorHref(live), PREFILL.has(slug)) : "#try";
  return (
    <a href={href} className={className}>
      Live Demo
    </a>
  );
}

export function ProductDoors({ slug, className = "" }: { slug: string; className?: string }) {
  const product = productBySlug(slug);
  const { doors, instead } = demoFor(slug);
  if (!product) return null;

  if (doors.length === 0) {
    return (
      <div className={`rounded-[22px] border border-slate-200 bg-white p-7 ${className}`}>
        <p className="text-[15px] leading-[1.55] text-slate-600">{instead}</p>
        <Link
          href="/book-demo"
          className="mt-5 inline-flex items-center gap-2 rounded-full px-6 py-3 text-[15px] font-semibold text-white transition-transform hover:-translate-y-[2px]"
          style={{ background: product.colour }}
        >
          <CalendarDays className="h-4 w-4" />
          Book a demo of {product.name}
        </Link>
      </div>
    );
  }

  return (
    <div className={className}>
      {/* The same grid as the page's own "rest of the ecosystem" row below it.
          At sm:grid-cols-2 alone, a product with one door (Master, Kids) drew
          a single card 880px wide on a desktop and left the other half of the
          row empty. */}
      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        {doors.map((d) => (
          <a
            key={d.label}
            href={withDemo(doorHref(d), PREFILL.has(slug))}
            target="_blank"
            rel="noreferrer"
            className="group flex items-center gap-4 rounded-[20px] border border-slate-200 bg-white p-5 transition-[border-color,box-shadow] hover:shadow-[0_14px_38px_rgba(11,27,58,.1)]"
            style={{ borderColor: `${d.colour}33` }}
          >
            <span
              className="grid h-12 w-12 shrink-0 place-items-center rounded-[14px]"
              style={{ background: d.tint, color: d.colour }}
            >
              <d.icon className="h-5 w-5" strokeWidth={2.2} />
            </span>
            <span className="min-w-0 flex-1">
              <span className="block text-[16px] font-semibold text-black">{d.label}</span>
              <span className="block text-[13px] leading-[1.4] text-slate-500">{d.caption}</span>
            </span>
            <ArrowRight
              className="h-5 w-5 shrink-0 transition-transform group-hover:translate-x-0.5"
              style={{ color: d.colour }}
            />
          </a>
        ))}
      </div>
      <p className="mt-4 text-[13px] text-slate-500">
        {slug === "erp"
          ? "Each portal runs a pre-signed-in demo account — nothing to type. "
          : slug === "kids-tutor"
            ? "No account to make, and nothing leaves the device. "
            : slug === "labs"
              ? "No account to make — each opens the lab's demo school in that role. "
            : "Each one opens its own sign-in. A student or teacher who comes from their school's ERP is signed in on arrival. "}
        <Link href="/book-demo" className="font-semibold text-site-blue hover:underline">
          Book a guided demo
        </Link>{" "}
        if you would rather be shown.
      </p>
    </div>
  );
}
