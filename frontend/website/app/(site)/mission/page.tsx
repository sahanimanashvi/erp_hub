import type { Metadata } from "next";
import Link from "next/link";
import { ArrowRight } from "lucide-react";
import { Mission } from "@/components/site/Mission";
import { productPages } from "@/lib/products-v3";

/**
 * /mission — the mission scene, as a page of its own.
 *
 * The scene is the homepage's <Mission /> exactly as it stands, imported, not
 * copied: one component, so the page and the homepage can never drift apart
 * and a change to the statements is made once.
 *
 * What the page adds is what a section cannot carry — who each promise is to,
 * and the way onward to the product that keeps it.
 */
export const metadata: Metadata = {
  title: "Our mission — Skolar Bot",
  description:
    "To empower schools and every learner with AI technology that simplifies operations, enhances learning, and inspires progress for all.",
  alternates: { canonical: "/mission" },
};

/** Each promise, and the product that keeps it. */
const KEPT: { who: string; promise: string; slug: string }[] = [
  { who: "For Schools", promise: "Smarter management, better efficiency", slug: "erp" },
  { who: "For Teachers", promise: "Effortless teaching, stronger impact", slug: "master" },
  { who: "For Students", promise: "Personalized learning, brighter future", slug: "tutor" },
  { who: "For Parents", promise: "Stay connected, always informed", slug: "kids-tutor" },
];

export default function MissionPage() {
  return (
    // Chrome (components/layout/Chrome.tsx) already wraps every route in
    // the Header, a <main> and the Footer, so rendering them again here
    // drew the footer twice, stacked a second fixed header on the first
    // and nested a <main> inside a <main>.
    //
    // pt: the Header is FIXED, so it takes no space in the flow. The two
    // numbers are HEADER_H in components/layout/Header.tsx.
    <div className="pt-[60px] font-[family-name:var(--font-poppins)] text-black lg:pt-[72px]">
      {/* The scene is written to fill the screen on the homepage, where it is
          one stop in a scroll. Here it is the top of a page that continues
          below it, and a full viewport leaves the scene floating in half a
          screen of cream. The rule is dropped for this page only — in a
          wrapper, so the component itself is untouched and the homepage
          keeps it. */}
      <div className="[&>section]:min-h-0 [&>section]:py-12">
        <Mission />
      </div>

      <section className="bg-white px-4 py-16 sm:px-8 lg:px-12">
        <div className="mx-auto max-w-site-inner">
          <h2 className="max-w-[820px] text-[clamp(24px,2.8vw,38px)] font-bold leading-[1.2] tracking-[-.02em]">
            A mission is only what it changes for the person in front of it.
          </h2>
          <p className="mt-4 max-w-[720px] text-[16px] leading-[1.6] text-slate-600">
            Four promises, and the product that keeps each one.
          </p>

          <div className="mt-9 grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
            {KEPT.map((k) => {
              const p = productPages.find((x) => x.slug === k.slug)!;
              return (
                <Link
                  key={k.who}
                  href={`/products/${p.slug}`}
                  className="group flex flex-col rounded-[18px] border border-slate-200 p-6 transition-colors hover:border-slate-400"
                >
                  <span
                    className="grid h-11 w-11 place-items-center rounded-[13px]"
                    style={{ background: p.tint, color: p.colour }}
                  >
                    <p.Icon className="h-5 w-5" strokeWidth={2.2} />
                  </span>
                  <h3 className="mt-4 text-[13px] font-bold uppercase tracking-[.1em] text-slate-500">{k.who}</h3>
                  <p className="mt-1.5 text-[16.5px] font-semibold leading-snug">{k.promise}</p>
                  <span
                    className="mt-auto inline-flex items-center gap-1.5 pt-5 text-[13px] font-semibold"
                    style={{ color: p.colour }}
                  >
                    {p.name}
                    <ArrowRight className="h-4 w-4 transition-transform group-hover:translate-x-0.5" />
                  </span>
                </Link>
              );
            })}
          </div>
        </div>
      </section>

      <section className="bg-white px-4 pb-20 sm:px-8 lg:px-12">
        <div className="mx-auto max-w-site-inner rounded-[24px] px-8 py-10 text-center" style={{ background: "#13253F" }}>
          <h2 className="text-[clamp(23px,2.6vw,33px)] font-bold tracking-[-.02em] text-white">
            See whether we keep it.
          </h2>
          <p className="mx-auto mt-3 max-w-[560px] text-[15.5px] leading-[1.6] text-white/75">
            The live demo is the real product with a real school's data in it. Nothing is staged.
          </p>
          <div className="mt-7 flex flex-wrap justify-center gap-4">
            <Link
              href="/demo"
              className="sb-press inline-flex items-center gap-2 rounded-full bg-[#FF5A00] px-8 py-3.5 text-[17px] font-medium text-white transition-transform hover:-translate-y-[2px]"
            >
              Live demo <ArrowRight className="h-5 w-5" />
            </Link>
            <Link
              href="/about"
              className="sb-press inline-flex items-center rounded-full border border-white/30 px-8 py-3.5 text-[17px] text-white transition-colors hover:border-white"
            >
              About us
            </Link>
          </div>
        </div>
      </section>
    </div>
  );
}
