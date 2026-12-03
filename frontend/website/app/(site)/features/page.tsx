import type { Metadata } from "next";
import Link from "next/link";
import { ArrowRight } from "lucide-react";
import { Container } from "@/components/ui/primitives";
import { moduleCategoryMeta, modules } from "@/lib/site";
import { moduleSlug, themeFor } from "@/lib/features";
import { featureMeta } from "@/seo/feature-meta";
import { JsonLd, SITE_URL } from "@/seo/structured-data";

/**
 * /features — the hub every feature page's breadcrumb points at.
 *
 * Until this existed the "Features" crumb on all 55 feature pages was a 404,
 * the BreadcrumbList markup would have pointed at a dead URL, and the pages
 * had no crawlable parent. It is also a page of its own: the query
 * "school ERP modules" wants exactly this list.
 */
export const metadata: Metadata = {
  title: "All Features — School ERP Modules, AI Tutor, LMS & More",
  description: `Every Skolar Bot module in one place — ${modules.length}+ features across admissions, fees, attendance, exams, timetable, transport, communication, HR and reports, plus the AI Tutor and LMS.`,
  alternates: { canonical: "/features" },
};

export default function FeaturesHubPage() {
  const categories = Object.keys(moduleCategoryMeta).filter((c) => modules.some((m) => m.category === c));

  return (
    <div className="bg-white">
      <JsonLd
        data={{
          "@context": "https://schema.org",
          "@type": "BreadcrumbList",
          itemListElement: [
            { "@type": "ListItem", position: 1, name: "Home", item: `${SITE_URL}/` },
            { "@type": "ListItem", position: 2, name: "Features" },
          ],
        }}
      />
      <section className="border-b border-slate-100 bg-gradient-to-b from-brand-50 to-white pt-24 pb-14">
        <Container>
          <nav className="flex items-center gap-2 text-sm text-slate-500">
            <Link href="/" className="transition-colors hover:text-slate-800">Home</Link>
            <span>/</span>
            <span className="font-medium text-slate-700">Features</span>
          </nav>
          <h1 className="mt-6 text-4xl font-bold tracking-tight text-slate-900 sm:text-5xl">
            Every module of the Skolar Bot School ERP
          </h1>
          <p className="mt-4 max-w-2xl text-lg leading-relaxed text-slate-600">
            {modules.length}+ features that share one student, staff and fee record — so admissions flow into
            classes, marks into report cards, and leave into the timetable without a second entry.
          </p>
        </Container>
      </section>

      {categories.map((cat) => {
        const meta = moduleCategoryMeta[cat];
        const t = themeFor(cat);
        const items = modules.filter((m) => m.category === cat);
        return (
          <section key={cat} className="border-b border-slate-100 py-14">
            <Container>
              <div className="flex items-start gap-3">
                {meta?.icon && (
                  <span className={`grid h-10 w-10 shrink-0 place-items-center rounded-xl ${t.chip}`}>
                    <meta.icon className="h-5 w-5" />
                  </span>
                )}
                <div>
                  <h2 className="text-2xl font-bold tracking-tight text-slate-900">{cat}</h2>
                  {meta?.subtitle && <p className="mt-1 text-slate-600">{meta.subtitle}</p>}
                </div>
              </div>
              <ul className="mt-8 grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
                {items.map((m) => {
                  const slug = moduleSlug(m.title);
                  const seo = featureMeta[slug];
                  return (
                    <li key={slug}>
                      <Link
                        href={`/features/${slug}`}
                        className={`group flex h-full flex-col rounded-2xl border border-slate-100 bg-white p-5 shadow-soft transition hover:-translate-y-1 ${t.relatedBorder} hover:shadow-lg`}
                      >
                        <span className={`grid h-10 w-10 place-items-center rounded-xl ${t.chip}`}>
                          <m.icon className="h-5 w-5" />
                        </span>
                        <span className="mt-4 text-base font-bold text-slate-900">{seo?.seoName ?? m.title}</span>
                        <span className="mt-1 flex-1 text-sm leading-relaxed text-slate-600">{m.body}</span>
                        <span className={`mt-4 inline-flex items-center gap-1 text-sm font-semibold ${t.accentText}`}>
                          Learn more <ArrowRight className="h-4 w-4 transition-transform group-hover:translate-x-0.5" />
                        </span>
                      </Link>
                    </li>
                  );
                })}
              </ul>
            </Container>
          </section>
        );
      })}

      <section className="py-16">
        <Container>
          <div className="rounded-3xl bg-ink-900 px-8 py-12 text-center text-white">
            <h2 className="text-2xl font-bold sm:text-3xl">See any of these on your own school&apos;s data</h2>
            <p className="mt-3 text-white/75">A personalised walkthrough, or the live demo right now — pre-signed-in, no set-up.</p>
            <div className="mt-6 flex flex-wrap justify-center gap-3">
              <Link href="/book-demo" className="inline-flex items-center gap-2 rounded-full bg-gradient-to-r from-accent-400 to-accent-500 px-6 py-3 font-semibold text-white">
                Book a demo <ArrowRight className="h-4 w-4" />
              </Link>
              <Link href="/demo" className="inline-flex items-center gap-2 rounded-full border border-white/30 px-6 py-3 font-semibold text-white hover:bg-white/10">
                Open the live demo
              </Link>
            </div>
          </div>
        </Container>
      </section>
    </div>
  );
}
