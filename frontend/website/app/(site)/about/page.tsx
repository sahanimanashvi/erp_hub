import type { Metadata } from "next";
import Link from "next/link";
import { ArrowRight } from "lucide-react";
import { buildPrinciples, site } from "@/lib/site";
import { productPages } from "@/lib/products-v3";

/**
 * /about — the page "About Us" in the nav has always promised.
 *
 * It pointed at /#about, a mission strip on the homepage, which is not what a
 * school looks for when it is deciding whether to hand over its data.
 *
 * Everything here is a fact the codebase already holds: the legal entity, the
 * products, the contact details, the mission statement the homepage carries.
 * There is no founding story, no team and no history, because none of that
 * exists anywhere to be taken from — and inventing a company's past is the one
 * thing an About page must not do.
 */
export const metadata: Metadata = {
  title: `About ${site.name} — the AI-powered school ecosystem`,
  description: `${site.name} is built by ${site.company}: a School ERP, AI Tutor, Smart Classroom, Kids Tutor and AI Labs on one platform, for schools, teachers, students and parents.`,
  alternates: { canonical: "/about" },
};

export default function AboutPage() {
  return (
    // Chrome (components/layout/Chrome.tsx) already wraps every route in
    // the Header, a <main> and the Footer, so rendering them again here
    // drew the footer twice, stacked a second fixed header on the first
    // and nested a <main> inside a <main>.
    //
    // pt: the Header is FIXED, so it takes no space in the flow. The two
    // numbers are HEADER_H in components/layout/Header.tsx.
    <div className="bg-white pt-[60px] font-[family-name:var(--font-poppins)] text-black lg:pt-[72px]">
      <section className="px-4 pb-14 pt-12 sm:px-8 lg:px-12">
        <div className="mx-auto max-w-site-inner">
          <span className="inline-flex rounded-full bg-site-blue-tint px-4 py-2 text-[12px] font-bold uppercase tracking-[.12em] text-site-blue">
            About us
          </span>
          <h1 className="mt-6 max-w-[950px] text-[clamp(34px,4.6vw,60px)] font-bold leading-[1.08] tracking-[-.03em]">
            We build the platform a school runs on.
          </h1>
          <p className="mt-6 max-w-[760px] text-[18px] leading-[1.55] text-slate-600">
            {site.description}
          </p>
        </div>
      </section>

      <section className="px-4 py-14 sm:px-8 lg:px-12" style={{ background: "#FAFBFE" }}>
        <div className="mx-auto max-w-site-inner">
          <h2 className="text-[clamp(24px,2.8vw,36px)] font-bold tracking-[-.02em]">Our mission</h2>
          <p className="mt-5 max-w-[900px] text-[clamp(19px,2.1vw,30px)] font-semibold leading-[1.3] tracking-[-.01em]">
            To empower schools and every learner with{" "}
            <span className="text-[#FF5A00]">AI technology</span> that simplifies operations,
            enhances learning, and inspires progress for all.
          </p>
          <Link
            href="/mission"
            className="mt-6 inline-flex items-center gap-2 text-[15px] font-semibold text-site-blue hover:underline"
          >
            What that means for each person
            <ArrowRight className="h-4 w-4" />
          </Link>
        </div>
      </section>

      <section className="px-4 py-14 sm:px-8 lg:px-12">
        <div className="mx-auto max-w-site-inner">
          <h2 className="text-[clamp(24px,2.8vw,36px)] font-bold tracking-[-.02em]">What we have built</h2>
          <p className="mt-3 max-w-[760px] text-[15.5px] leading-[1.55] text-slate-600">
            Five products that share one school record, one login and one assistant.
          </p>
          <div className="mt-8 grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
            {productPages.map((p) => (
              <Link
                key={p.slug}
                href={`/products/${p.slug}`}
                className="group rounded-[18px] border border-slate-200 p-5 transition-colors hover:border-slate-400"
              >
                <span className="grid h-11 w-11 place-items-center rounded-[13px]" style={{ background: p.tint, color: p.colour }}>
                  <p.Icon className="h-5 w-5" strokeWidth={2.2} />
                </span>
                <h3 className="mt-4 text-[17px] font-semibold">{p.name}</h3>
                <p className="mt-1.5 text-[13.5px] leading-[1.5] text-slate-600">{p.cardBlurb}</p>
                <span className="mt-4 inline-flex items-center gap-1.5 text-[13px] font-semibold" style={{ color: p.colour }}>
                  Explore
                  <ArrowRight className="h-4 w-4 transition-transform group-hover:translate-x-0.5" />
                </span>
              </Link>
            ))}
          </div>
        </div>
      </section>

      <section className="px-4 py-14 sm:px-8 lg:px-12" style={{ background: "#FAFBFE" }}>
        <div className="mx-auto max-w-site-inner">
          <h2 className="text-[clamp(24px,2.8vw,36px)] font-bold tracking-[-.02em]">How we build it</h2>
          <div className="mt-8 grid gap-4 md:grid-cols-3">
            {buildPrinciples.map((b) => (
              <div key={b.title} className="rounded-[18px] border border-slate-200 bg-white p-6">
                <h3 className="text-[17px] font-semibold">{b.title}</h3>
                <p className="mt-2 text-[14px] leading-[1.55] text-slate-600">{b.body}</p>
              </div>
            ))}
          </div>
        </div>
      </section>

      <section className="px-4 py-14 sm:px-8 lg:px-12">
        <div className="mx-auto max-w-site-inner">
          <h2 className="text-[clamp(24px,2.8vw,36px)] font-bold tracking-[-.02em]">The company</h2>
          <dl className="mt-8 grid gap-px overflow-hidden rounded-[18px] border border-slate-200 bg-slate-200 sm:grid-cols-3">
            {[
              ["Legal entity", site.company],
              ["Phone", site.phone],
              ["Email", site.email],
            ].map(([k, v]) => (
              <div key={k} className="bg-white px-6 py-5">
                <dt className="text-[12px] font-bold uppercase tracking-[.1em] text-slate-500">{k}</dt>
                <dd className="mt-1.5 text-[16px] font-medium">{v}</dd>
              </div>
            ))}
          </dl>
          <div className="mt-8 flex flex-wrap gap-4">
            <Link
              href="/contact"
              className="sb-press inline-flex items-center gap-2 rounded-full bg-[#FF5A00] px-8 py-3.5 text-[17px] font-medium text-white transition-transform hover:-translate-y-[2px]"
            >
              Contact us <ArrowRight className="h-5 w-5" />
            </Link>
            <Link
              href="/book-demo"
              className="sb-press inline-flex items-center rounded-full border border-slate-200 px-8 py-3.5 text-[17px] transition-colors hover:border-slate-400"
            >
              Book a demo
            </Link>
          </div>
        </div>
      </section>
    </div>
  );
}
