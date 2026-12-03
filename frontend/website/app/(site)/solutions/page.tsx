import type { Metadata } from "next";
import Link from "next/link";
import { ArrowRight, Check } from "lucide-react";
import { solutions } from "@/lib/site";
import { productPages } from "@/lib/products-v3";

/**
 * /solutions — by audience rather than by product.
 *
 * "Solutions" in the nav pointed at /#solutions, a homepage section that went
 * when the homepage became about the platform. The audiences it described are
 * still the right way in for a reader who knows who they are but not which of
 * five products they want.
 *
 * The four audiences and their three points each are `solutions` in lib/site —
 * the site's own words. What is added is the route onward: which products
 * serve that audience, so the page ends somewhere rather than at a list.
 */
export const metadata: Metadata = {
  title: "Solutions — for schools, teachers, students and parents | Skolar Bot",
  description:
    "What Skolar Bot does for each person in a school: unified operations for schools, less paperwork for teachers, real-time updates for parents, and personalised learning for students.",
  alternates: { canonical: "/solutions" },
};

/** Which products speak to each audience, by slug. */
const ROUTES: Record<string, string[]> = {
  "For Schools": ["erp", "master"],
  "For Teachers": ["master", "erp", "tutor"],
  "For Parents": ["erp", "kids-tutor"],
  "For Students": ["tutor", "labs", "kids-tutor"],
};

const TONE: Record<string, { colour: string; tint: string }> = {
  brand: { colour: "#1D6FE8", tint: "#E3EDFD" },
  feature: { colour: "#7C1FE8", tint: "#F1E8FD" },
  accent: { colour: "#FF7300", tint: "#FFF0DE" },
  success: { colour: "#12B01E", tint: "#E3F7E6" },
};

export default function SolutionsPage() {
  return (
    // Chrome (components/layout/Chrome.tsx) already wraps every route in
    // the Header, a <main> and the Footer, so rendering them again here
    // drew the footer twice, stacked a second fixed header on the first
    // and nested a <main> inside a <main>.
    //
    // pt: the Header is FIXED, so it takes no space in the flow. The two
    // numbers are HEADER_H in components/layout/Header.tsx.
    <div className="bg-white pt-[60px] font-[family-name:var(--font-poppins)] text-black lg:pt-[72px]">
      <section className="px-4 pb-12 pt-12 sm:px-8 lg:px-12">
        <div className="mx-auto max-w-site-inner">
          <span className="inline-flex rounded-full bg-site-blue-tint px-4 py-2 text-[12px] font-bold uppercase tracking-[.12em] text-site-blue">
            Solutions
          </span>
          <h1 className="mt-6 max-w-[950px] text-[clamp(34px,4.6vw,60px)] font-bold leading-[1.08] tracking-[-.03em]">
            One platform. Four people who need different things from it.
          </h1>
          <p className="mt-6 max-w-[740px] text-[18px] leading-[1.55] text-slate-600">
            If you know who you are but not which of the five products you want, start here.
          </p>
        </div>
      </section>

      <section className="px-4 pb-16 sm:px-8 lg:px-12">
        <div className="mx-auto grid max-w-site-inner gap-5 lg:grid-cols-2">
          {solutions.map((s) => {
            const t = TONE[s.tone] ?? TONE.brand!;
            const picks = (ROUTES[s.audience] ?? [])
              .map((slug) => productPages.find((p) => p.slug === slug))
              .filter(Boolean);
            return (
              <div key={s.audience} className="rounded-[22px] border border-slate-200 p-7 lg:p-8">
                <span
                  className="inline-flex rounded-full px-4 py-1.5 text-[12px] font-bold uppercase tracking-[.1em]"
                  style={{ background: t.tint, color: t.colour }}
                >
                  {s.audience}
                </span>
                <ul className="mt-6 space-y-3">
                  {s.points.map((pt) => (
                    <li key={pt} className="flex items-start gap-2.5">
                      <span
                        className="mt-[3px] grid h-5 w-5 shrink-0 place-items-center rounded-full"
                        style={{ background: t.tint, color: t.colour }}
                      >
                        <Check className="h-3 w-3" strokeWidth={3.5} />
                      </span>
                      <span className="text-[15.5px] leading-[1.5]">{pt}</span>
                    </li>
                  ))}
                </ul>
                <div className="mt-7 border-t border-slate-100 pt-5">
                  <p className="text-[12px] font-bold uppercase tracking-[.1em] text-slate-500">
                    Start with
                  </p>
                  <div className="mt-3 flex flex-wrap gap-2.5">
                    {picks.map((p) => (
                      <Link
                        key={p!.slug}
                        href={`/products/${p!.slug}`}
                        className="group inline-flex items-center gap-2 rounded-full border border-slate-200 px-4 py-2 text-[13.5px] font-medium transition-colors hover:border-slate-400"
                      >
                        <span className="h-2.5 w-2.5 rounded-full" style={{ background: p!.colour }} />
                        {p!.name}
                        <ArrowRight className="h-3.5 w-3.5 text-slate-400 transition-transform group-hover:translate-x-0.5" />
                      </Link>
                    ))}
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      </section>

      <section className="px-4 pb-20 sm:px-8 lg:px-12">
        <div className="mx-auto max-w-site-inner rounded-[24px] px-8 py-10 text-center" style={{ background: "#13253F" }}>
          <h2 className="text-[clamp(24px,2.8vw,34px)] font-bold tracking-[-.02em] text-white">
            Not sure which one you need?
          </h2>
          <p className="mx-auto mt-3 max-w-[560px] text-[15.5px] leading-[1.6] text-white/75">
            Tell us how your school runs today and we will say which of the five is worth starting
            with — and which can wait.
          </p>
          <div className="mt-7 flex flex-wrap justify-center gap-4">
            <Link
              href="/book-demo"
              className="sb-press inline-flex items-center gap-2 rounded-full bg-[#FF5A00] px-8 py-3.5 text-[17px] font-medium text-white transition-transform hover:-translate-y-[2px]"
            >
              Book a demo <ArrowRight className="h-5 w-5" />
            </Link>
            <Link
              href="/contact"
              className="sb-press inline-flex items-center rounded-full border border-white/30 px-8 py-3.5 text-[17px] text-white transition-colors hover:border-white"
            >
              Contact us
            </Link>
          </div>
        </div>
      </section>
    </div>
  );
}
