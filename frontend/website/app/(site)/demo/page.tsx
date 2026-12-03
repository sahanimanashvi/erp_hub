"use client";

import { Container, Eyebrow, Reveal } from "@/components/ui/primitives";
import { PortalLogin } from "@/components/PortalLogin";
import { BookDemoButton } from "@/components/BookDemoCta";
import { ProductDoors } from "@/components/site/ProductDoors";
import { productPages } from "@/lib/products-v3";

/**
 * The demo entry point — one sign-in screen for every portal.
 *
 * This used to be nine "Launch Demo" cards across two products, which asked a
 * visitor to decide which of nine doors was theirs before they had seen
 * anything. The mobile app already solved that: one login, and the portal is a
 * choice you make on it rather than a menu you navigate first. The web now
 * matches, so the product looks like one product on both.
 *
 * A name-and-email gate (DemoGate) stood in front of this for a while; it was
 * taken out so visitors land straight on the sign-in screen again. Without it
 * no visitor token is sent, so the portals' free AI chats are counted against
 * the shared demo account rather than per visitor.
 */
export default function DemoPage() {
  return (
    // bg-haze is the ground the six portals already sit their cards on. A
    // white card on a white page cannot read as raised however good its
    // shadow is — there is nothing for it to be raised OFF. This is the same
    // token, so the demo screen and the product behind it share one surface.
    <section className="bg-haze py-16 sm:py-20">
      <Container>
        <Reveal className="text-center">
          <Eyebrow>Try it live</Eyebrow>
          {/* The page's one H1: the lockup below is the visual heading, but a
              search engine needs the words. */}
          <h1 className="mt-3 text-2xl font-bold tracking-tight text-ink-900 sm:text-3xl">
            Try Skolar Bot — every product, live
          </h1>
          {/* The other way in: a school that would rather be shown than
              explore alone. Up here, not only in the footnote, because the
              portal card below is a full screen tall on a phone. */}
          <div className="mt-5 flex flex-col items-center gap-2">
            <BookDemoButton />
            <span className="text-xs text-slate-500">or explore on your own below</span>
          </div>
        </Reveal>
        <Reveal delay={0.06}>
          {/* Tight to the eyebrow: the lockup is the heading this section
              actually has, so a large gap read as a missing title rather than
              as breathing room. */}
          <div className="mt-4">
            <PortalLogin />
          </div>
        </Reveal>
        {/* The other four products. The ERP's four portals are the cards above;
            these are the doors that existed but were reachable from nowhere —
            the page has promised "and AI Tutor" in its heading and its search
            description the whole time, with only ERP tiles under it. A product
            with no app yet shows the booking button, not a dead door. */}
        <Reveal delay={0.1}>
          <div className="mt-14 space-y-10">
            <div className="text-center">
              <h2 className="text-xl font-bold tracking-tight text-ink-900 sm:text-2xl">
                The rest of the platform
              </h2>
              <p className="mt-2 text-sm text-slate-500">
                Four more products, each with its own sign-in.
              </p>
            </div>
            {productPages
              .filter((p) => p.slug !== "erp")
              .map((p) => (
                <div key={p.slug}>
                  <div className="mb-4 flex items-center gap-3">
                    <span
                      className="grid h-10 w-10 shrink-0 place-items-center rounded-[12px]"
                      style={{ background: p.tint, color: p.colour }}
                    >
                      <p.Icon className="h-5 w-5" strokeWidth={2.2} />
                    </span>
                    <span className="min-w-0">
                      <span className="block text-[17px] font-semibold text-ink-900">{p.name}</span>
                      <span className="block text-[13px] text-slate-500">{p.kicker}</span>
                    </span>
                    <a
                      href={`/products/${p.slug}`}
                      className="ml-auto shrink-0 text-[13px] font-semibold text-site-blue hover:underline"
                    >
                      What it does →
                    </a>
                  </div>
                  <ProductDoors slug={p.slug} />
                </div>
              ))}
          </div>
        </Reveal>
        <Reveal delay={0.12}>
          <p className="mt-10 text-center text-sm text-slate-500">
            Every portal runs a pre-signed-in demo account — no credentials needed. Prefer a guided walkthrough?{" "}
            <a href="/book-demo" className="font-semibold text-brand-600 hover:text-brand-700">
              Book a live demo →
            </a>
          </p>
        </Reveal>
      </Container>
    </section>
  );
}
