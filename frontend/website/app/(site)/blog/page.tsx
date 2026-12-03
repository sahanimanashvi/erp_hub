import type { Metadata } from "next";
import Link from "next/link";
import { ArrowRight, BookOpen, Search } from "lucide-react";
import { FeaturedPost, PostCard } from "@/components/blog/PostCard";
import { AllArticlesIcon, sectionIcon } from "@/components/blog/SectionIcon";
import { Subscribe } from "@/components/blog/Subscribe";
import { blogPosts, blogSections } from "@/lib/blog";
import { site } from "@/lib/site";

/**
 * /blog — the newest post across the top, the next three under "Explore latest
 * insights", and every post at ?view=all. A section (?section=), a tag (?tag=)
 * or a search (?q=) shows all its matches. Posts and sections are written in
 * /blog-admin; the "Stay updated" box at the foot keeps subscribers for it.
 */
const LATEST = 3;
export const revalidate = 60;

export const metadata: Metadata = {
  title: `Blog — ${site.name}`,
  description: `Articles from ${site.name} on running a school with AI: ERP, teaching, learning, parents and product updates.`,
  alternates: { canonical: "/blog" },
};

export default async function BlogPage({ searchParams }: { searchParams: Promise<{ section?: string; q?: string; tag?: string; view?: string }> }) {
  const sp = await searchParams;
  const section = (sp.section ?? "").trim();
  const q = (sp.q ?? "").trim();
  const tag = (sp.tag ?? "").trim();
  const viewAll = sp.view === "all";
  const [sections, posts] = await Promise.all([blogSections(), blogPosts({ section, q, tag })]);
  const all = sections ?? [];
  const items = posts?.items ?? [];
  const active = all.find((s) => s.slug === section) ?? null;
  const filtering = !!(section || q || tag);
  const landing = !filtering && !viewAll;
  const lead = landing ? items[0] : undefined;
  const rest = landing ? items.slice(1, 1 + LATEST) : items;
  const more = landing && items.length > 1 + LATEST;
  const shown = all.filter((s) => (s.posts ?? 0) > 0 || s.slug === section);
  const unavailable = posts === null;

  const tab = (href: string, label: string, on: boolean, Icon: typeof AllArticlesIcon) => (
    <Link key={href} href={href} scroll={false} aria-current={on ? "page" : undefined}
      className={`inline-flex shrink-0 items-center gap-2.5 rounded-full border px-5 py-2.5 text-[15px] font-semibold transition ${on
        ? "border-brand-600 bg-brand-600 text-white shadow-[0_10px_24px_-10px_rgba(0,84,248,.7)]"
        : "border-site-navy/10 bg-white text-site-navy shadow-[0_6px_20px_rgba(11,27,58,.05)] hover:border-brand-600/40 hover:text-brand-600"}`}>
      <Icon className="h-5 w-5" /> {label}
    </Link>
  );

  return (
    <>
      <main className="bg-white pt-[68px] font-[family-name:var(--font-poppins)] text-black">
        <section className="relative overflow-hidden px-4 pb-12 pt-14 sm:px-8 lg:px-12" style={{ background: "linear-gradient(180deg,#F3F7FF 0%,#FFFFFF 100%)" }}>
          <div className="pointer-events-none absolute -right-24 -top-24 h-[340px] w-[340px] rounded-full bg-site-blue/10 blur-3xl" />
          <div className="pointer-events-none absolute -left-24 top-24 h-[260px] w-[260px] rounded-full bg-site-orange/10 blur-3xl" />
          <div className="relative mx-auto max-w-[1240px]">
            <span className="inline-flex items-center gap-2 rounded-full bg-site-blue-tint px-4 py-2 text-[12px] font-bold uppercase tracking-[.12em] text-site-blue">
              <BookOpen className="h-4 w-4" /> The {site.name} blog
            </span>
            <h1 className="mt-6 max-w-[860px] text-[clamp(34px,4.4vw,56px)] font-bold leading-[1.08] tracking-[-.03em] text-site-navy">
              {active ? active.name : "Ideas and updates for schools that run on AI"}
            </h1>
            <p className="mt-5 max-w-[720px] text-[18px] leading-[1.6] text-slate-600">
              {active?.description || "Practical writing for principals, teachers and school teams — and what is new across the platform."}
            </p>
            <form action="/blog" className="mt-8 flex max-w-[560px] items-center gap-2 rounded-full border border-site-navy/10 bg-white p-1.5 pl-5 shadow-[0_12px_40px_rgba(11,27,58,.07)] focus-within:border-site-blue/50">
              <Search className="h-5 w-5 shrink-0 text-site-navy/40" />
              {section && <input type="hidden" name="section" value={section} />}
              <input name="q" defaultValue={q} placeholder="Search articles" aria-label="Search articles"
                className="min-w-0 flex-1 bg-transparent py-2 text-[16px] text-site-navy outline-none placeholder:text-slate-400" />
              <button type="submit" className="rounded-full bg-site-navy px-5 py-2.5 text-[14.5px] font-semibold text-white transition hover:bg-site-blue">Search</button>
            </form>
          </div>
        </section>

        <section className="px-4 pb-20 sm:px-8 lg:px-12">
          <div className="mx-auto max-w-[1240px]">
            {shown.length > 0 && (
              <nav aria-label="Blog sections" className="-mx-4 flex gap-3 overflow-x-auto px-4 pb-3 pt-2 sm:mx-0 sm:flex-wrap sm:px-0">
                {tab("/blog", "All Articles", !section, AllArticlesIcon)}
                {shown.map((s) => tab(`/blog?section=${s.slug}`, s.name, s.slug === section, sectionIcon(s.name)))}
              </nav>
            )}

            {(q || tag) && (
              <p className="mt-6 text-[15px] text-slate-600">
                {posts?.total ?? 0} result{posts?.total === 1 ? "" : "s"} for <span className="font-semibold text-site-navy">{q ? `“${q}”` : `#${tag}`}</span>
                {" · "}<Link href={section ? `/blog?section=${section}` : "/blog"} className="font-semibold text-site-blue hover:underline">Clear</Link>
              </p>
            )}

            {lead && <FeaturedPost post={lead} sections={all} />}

            {rest.length > 0 && (
              <>
                {!filtering && (
                  <div className="mt-14 flex flex-wrap items-end justify-between gap-4">
                    <div>
                      <h2 className="text-[clamp(28px,3vw,40px)] font-bold leading-[1.1] tracking-[-.02em] text-site-navy">
                        {viewAll ? "All articles" : "Explore latest insights"}
                      </h2>
                      <p className="mt-2 max-w-[720px] text-[16px] text-slate-600">
                        Practical guides, product updates and ideas to make learning and school management smarter with AI.
                      </p>
                    </div>
                    {more && (
                      <Link href="/blog?view=all" className="inline-flex items-center gap-2 text-[15.5px] font-semibold text-brand-600 hover:underline">
                        View all articles <ArrowRight className="h-4 w-4" />
                      </Link>
                    )}
                    {viewAll && (
                      <Link href="/blog" className="inline-flex items-center gap-2 text-[15.5px] font-semibold text-brand-600 hover:underline">
                        Back to latest <ArrowRight className="h-4 w-4" />
                      </Link>
                    )}
                  </div>
                )}
                <div className="mt-8 grid gap-6 sm:grid-cols-2 lg:grid-cols-3">
                  {rest.map((p) => <PostCard key={p.id} post={p} sections={all} />)}
                </div>
              </>
            )}

            {items.length === 0 && (
              <div className="mt-10 rounded-[28px] border border-dashed border-site-navy/15 bg-site-tint px-6 py-16 text-center">
                <span className="mx-auto grid h-14 w-14 place-items-center rounded-2xl bg-white text-site-blue shadow-sm"><BookOpen className="h-6 w-6" /></span>
                <h2 className="mt-5 text-[22px] font-bold text-site-navy">
                  {unavailable ? "The blog could not be loaded" : filtering ? "No articles match" : "No articles yet"}
                </h2>
                <p className="mx-auto mt-2 max-w-[460px] text-[15.5px] text-slate-600">
                  {unavailable ? "Please try again in a moment." : filtering ? "Try another search or section." : "The first articles are on their way. Check back soon."}
                </p>
                {filtering && <Link href="/blog" className="mt-6 inline-flex items-center gap-2 rounded-full bg-site-navy px-5 py-2.5 text-[14.5px] font-semibold text-white hover:bg-site-blue">See all articles</Link>}
              </div>
            )}
          </div>
        </section>

        <section className="px-4 pb-20 sm:px-8 lg:px-12">
          <div className="mx-auto max-w-[1240px]"><Subscribe siteName={site.name} /></div>
        </section>
      </main>
    </>
  );
}
