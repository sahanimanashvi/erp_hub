import Link from "next/link";
import { ArrowRight } from "lucide-react";
import { SectionHeading, Accent, Blue } from "@/components/site/SectionHeading";
import { buildPrinciples, site } from "@/lib/site";

/**
 * About Us, on the homepage — the second stop in the nav's order, between the
 * hero and the mission.
 *
 * The nav has carried "About Us" since the redesign, but the homepage went
 * straight from the hero into the mission, so the word in the bar and the
 * order of the page disagreed. This is the short version of /about: the line
 * that page opens with, the site's own description of itself, and the three
 * principles it closes on — all read from lib/site, so the two cannot drift.
 * Anything longer belongs on /about, which this section's link opens.
 */
export function AboutUs() {
  return (
    <section className="bg-white px-4 py-[70px] sm:px-8 lg:px-12 lg:py-14">
      <div className="mx-auto max-w-site">
        <SectionHeading
          eyebrow="About Us"
          title={
            <>
              We Build The Platform A School <Accent>Runs On.</Accent>
            </>
          }
          subtitle={
            <>
              {site.name} Is Built By {site.company} — <Blue>Five Products</Blue> That Share One
              School Record, One Login And One Assistant.
            </>
          }
        />

        <div data-reveal className="mt-12 grid gap-5 md:grid-cols-3">
          {buildPrinciples.map((b) => (
            <div
              key={b.title}
              className="rounded-[22px] border border-slate-200 bg-white p-7 shadow-[0_10px_34px_rgba(11,27,58,.05)]"
            >
              <h3 className="text-[19px] font-semibold tracking-[-.01em] text-black">{b.title}</h3>
              <p className="mt-3 text-[15px] leading-[1.55] text-slate-600">{b.body}</p>
            </div>
          ))}
        </div>

        <div data-reveal className="mt-10 flex justify-center">
          <Link
            href="/about"
            className="group inline-flex items-center gap-2 rounded-full border border-site-blue/30 bg-site-blue-tint px-7 py-3 text-[15px] font-medium text-black transition-colors hover:border-site-blue hover:text-site-blue"
          >
            More about us
            <ArrowRight className="h-4 w-4 transition-transform group-hover:translate-x-0.5" />
          </Link>
        </div>
      </div>
    </section>
  );
}
