"use client";

import Link from "next/link";
import { ArrowRight } from "lucide-react";
import { useHashScroll } from "@/lib/useHashScroll";
import { ScrollProgress } from "@/components/site/ScrollProgress";
import { SiteNav } from "@/components/site/SiteNav";
import { Hero } from "@/components/site/Hero";
import { AboutUs } from "@/components/site/AboutUs";
import { Mission } from "@/components/site/Mission";
import { AiFeatures } from "@/components/site/AiFeatures";
import { SolutionsBand } from "@/components/site/SolutionsBand";
import { Products } from "@/components/site/Products";
import { LiveDemoStrip } from "@/components/site/LiveDemoStrip";
import { Benefits } from "@/components/site/Benefits";
import { Onboarding } from "@/components/site/Onboarding";
import { BookDemo } from "@/components/site/BookDemo";
import { PricingBand } from "@/components/site/PricingBand";
import { SHOW_PRICES } from "@/lib/pricing";
import { AppsBand } from "@/components/site/AppsBand";
import { SiteFooter } from "@/components/site/SiteFooter";
import { ScreenFrame } from "@/components/site/ScreenFrame";

/**
 * The homepage, per the "Skolar UI" handoff (2026-09): a light, Poppins page.
 *
 * Serves `/` (app/page.tsx). The previous homepage's sections are still on
 * disk in components/sections/ but no route renders them.
 *
 * On a laptop no section between the hero and the footer is taller than one
 * screen (ScreenFrame), and the nav's links land a section flush with the top
 * of the window; the sections they link to fill it. Hero Features is the exception —
 * it pins and turns its carousel over several screens of scrolling.
 *
 * <Anchor> keeps the old homepage's deep links alive: the header and footer on
 * every other page, the feature pages and links already out in emails and ads
 * point at /#about, /#contact, /#modules, /#solutions and /#home. Each lands
 * on the section that answers the same question here.
 *
 * Testimonials is not in the handoff, so it is not rendered; the component is
 * kept on disk.
 *
 * The homepage is about SKOLAR BOT, not about any one product. Three sections
 * that described the ERP alone — ErpFeatures (its module tour), RolePortals
 * (its four role logins) and Comparison (Skolar Bot against other ERPs) — now
 * live on /products/erp, where a reader has asked for the ERP. What is left
 * here says what the platform is and sends you to the product you came for.
 *
 * The motion on this page is CSS (app/globals.css, the sb* keyframes and the
 * [data-reveal] pass) with two small client pieces — ScrollProgress and the
 * hero's ParallaxScope — that write CSS variables instead of React state. The
 * page is complete and correct with none of it running.
 */
function Anchor({ id }: { id: string }) {
  return <span id={id} aria-hidden className="block h-0" />;
}

export function HomePage() {
  useHashScroll();

  return (
    <div className="bg-white font-[family-name:var(--font-poppins)] text-black">
      <ScrollProgress />
      <Anchor id="home" />
      <SiteNav />
      <Hero />

      {/* The nav's order, in the page's order. The bar reads Home · About Us ·
          Our Mission · Products · AI Features · Solutions · Pricing · Get the App, and
          until now the page ran Hero → Mission → Products → … — three of those
          words had no section at all and the two that did were out of order.
          Each section below is the short form of the page its nav entry opens;
          the long version stays on /about, /features and /solutions. */}
      <Anchor id="about" />
      <ScreenFrame>
        <AboutUs />
      </ScreenFrame>
      <Anchor id="mission" />
      <ScreenFrame>
        <Mission />
      </ScreenFrame>
      {/* The one way on to /mission from this page. The section above is the
          mission scene itself; that page carries what it means for each
          person. The strip continues the section's cream rather than starting
          a new ground, and sits outside ScreenFrame so it rides along with
          the section instead of being fitted to a screen of its own. */}
      <div
        className="px-4 pb-10 text-center sm:px-8 lg:px-12"
        style={{ background: "#FDF0D2" }}
      >
        <Link
          href="/mission"
          className="inline-flex items-center gap-2 text-[15px] font-medium text-site-blue hover:underline"
        >
          What our mission means for each person
          <ArrowRight className="h-4 w-4" />
        </Link>
      </div>
      {/* Not in a ScreenFrame: with two groups, three labels per card and the
          plan table it is taller than any screen even at ScreenFrame's
          smallest zoom, so fitting it only shrank its text and left bands
          either side. It runs full size and full width, and scrolls. */}
      <Products />
      <Anchor id="features" />
      <ScreenFrame>
        <AiFeatures />
      </ScreenFrame>
      <Anchor id="solutions" />
      <ScreenFrame>
        <SolutionsBand />
      </ScreenFrame>
      {SHOW_PRICES && (
        <>
          <Anchor id="pricing" />
          <ScreenFrame>
            <PricingBand />
          </ScreenFrame>
        </>
      )}
      <Anchor id="apps" />
      <ScreenFrame>
        <AppsBand />
      </ScreenFrame>

      {/* Below the seven: the sections the nav does not name — the live portals
          to try, the four roles in full, how a school goes live, and the ask. */}
      <ScreenFrame>
        <LiveDemoStrip />
      </ScreenFrame>
      <ScreenFrame>
        <Benefits />
      </ScreenFrame>
      <ScreenFrame>
        <Onboarding />
      </ScreenFrame>
      <Anchor id="contact" />
      <ScreenFrame>
        <BookDemo />
      </ScreenFrame>
      <SiteFooter />
    </div>
  );
}
