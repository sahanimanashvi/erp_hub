import Link from "next/link";
import { ArrowRight } from "lucide-react";
import { SectionHeading, Accent, Blue } from "@/components/site/SectionHeading";
import { modules, moduleCategories, moduleCategoryMeta } from "@/lib/site";

/**
 * AI Features, on the homepage — the nav's fifth stop, after Products.
 *
 * "AI Features" has pointed at /features since the module tour left the
 * homepage, so the homepage itself said nothing about them. This is the index
 * of that page: the nine areas the modules are grouped into, each with the
 * subtitle and the count lib/site already holds. Nothing is written here —
 * the counts come from the module list, so adding a module updates this
 * section on its own.
 */
const GROUPS = moduleCategories.map((cat) => ({
  cat,
  meta: moduleCategoryMeta[cat],
  count: modules.filter((m) => m.category === cat).length,
}));

export function AiFeatures() {
  return (
    <section className="bg-[#F4F8FF] px-4 py-[70px] sm:px-8 lg:px-12 lg:py-14">
      <div className="mx-auto max-w-site">
        <SectionHeading
          eyebrow="AI Features"
          title={
            <>
              Everything A School Runs On, <Accent>In One Place.</Accent>
            </>
          }
          subtitle={
            <>
              {modules.length} Modules Across {GROUPS.length} Areas — From Admissions To Analytics,{" "}
              <Blue>Each One AI-Assisted</Blue> And Reading The Same School Record.
            </>
          }
        />

        <div data-reveal className="mt-12 grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {GROUPS.map((g) => (
            <Link
              key={g.cat}
              href="/features"
              className="group rounded-[20px] border border-slate-200 bg-white p-6 transition-[border-color,box-shadow] hover:border-site-blue/40 hover:shadow-[0_14px_38px_rgba(29,111,232,.12)]"
            >
              <span className="flex items-center gap-3">
                <span className="grid h-11 w-11 shrink-0 place-items-center rounded-[13px] bg-site-blue-tint text-site-blue">
                  {g.meta && <g.meta.icon className="h-5 w-5" strokeWidth={2.2} />}
                </span>
                <span className="text-[17px] font-semibold leading-tight tracking-[-.01em] text-black">
                  {g.cat}
                </span>
              </span>
              <p className="mt-4 text-[14px] leading-[1.5] text-slate-600">{g.meta?.subtitle}</p>
              <span className="mt-4 inline-flex items-center gap-1.5 text-[13px] font-semibold text-site-blue">
                {g.count} {g.count === 1 ? "module" : "modules"}
                <ArrowRight className="h-4 w-4 transition-transform group-hover:translate-x-0.5" />
              </span>
            </Link>
          ))}
        </div>

        <div data-reveal className="mt-10 flex justify-center">
          <Link
            href="/features"
            className="group inline-flex items-center gap-2 rounded-full border border-site-blue/30 bg-white px-7 py-3 text-[15px] font-medium text-black transition-colors hover:border-site-blue hover:text-site-blue"
          >
            See every feature
            <ArrowRight className="h-4 w-4 transition-transform group-hover:translate-x-0.5" />
          </Link>
        </div>
      </div>
    </section>
  );
}
