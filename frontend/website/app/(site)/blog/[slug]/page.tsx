import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { ArrowLeft, ArrowRight } from "lucide-react";
import { Markdown } from "@/components/blog/Markdown";
import { Byline, PostCard, SectionPill } from "@/components/blog/PostCard";
import { ExitFeedback } from "@/components/blog/ExitFeedback";
import { ShareBar } from "@/components/blog/ShareBar";
import { blogPost, outline } from "@/lib/blog";
import { site } from "@/lib/site";

export const revalidate = 60;
const BASE = "https://skolarbot.com";

type Params = { params: Promise<{ slug: string }> };

export async function generateMetadata({ params }: Params): Promise<Metadata> {
  const { slug } = await params;
  const post = await blogPost(slug);
  if (!post) return { title: `Article not found — ${site.name}` };
  const image = post.cover_image ? (post.cover_image.startsWith("http") ? post.cover_image : `${BASE}${post.cover_image}`) : undefined;
  return {
    title: `${post.title} — ${site.name} Blog`,
    description: post.excerpt || undefined,
    alternates: { canonical: `/blog/${post.slug}` },
    openGraph: {
      type: "article", title: post.title, description: post.excerpt || undefined, url: `${BASE}/blog/${post.slug}`,
      publishedTime: post.published_at ?? undefined, modifiedTime: post.updated_at ?? undefined,
      authors: post.author_name ? [post.author_name] : undefined, tags: post.tags,
      ...(image ? { images: [{ url: image }] } : {}),
    },
    twitter: { card: image ? "summary_large_image" : "summary", title: post.title, description: post.excerpt || undefined, ...(image ? { images: [image] } : {}) },
  };
}

export default async function BlogPostPage({ params }: Params) {
  const { slug } = await params;
  const post = await blogPost(slug);
  if (!post) notFound();
  const toc = outline(post.body);
  const url = `${BASE}/blog/${post.slug}`;
  const jsonLd = {
    "@context": "https://schema.org", "@type": "BlogPosting",
    headline: post.title, description: post.excerpt || undefined,
    datePublished: post.published_at, dateModified: post.updated_at,
    author: post.author_name ? { "@type": "Person", name: post.author_name } : { "@type": "Organization", name: site.name },
    publisher: { "@type": "Organization", name: site.name, logo: { "@type": "ImageObject", url: `${BASE}/skolarbot-mark.png` } },
    mainEntityOfPage: url,
    ...(post.cover_image ? { image: post.cover_image.startsWith("http") ? post.cover_image : `${BASE}${post.cover_image}` } : {}),
  };

  return (
    <>
      <main className="bg-white pt-[68px] font-[family-name:var(--font-poppins)] text-black">
        <ExitFeedback slug={post.slug} />
        <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: JSON.stringify(jsonLd).replace(/</g, "\\u003c") }} />
        <article>
          <header className="px-4 pb-10 pt-10 sm:px-8 lg:px-12" style={{ background: "linear-gradient(180deg,#F3F7FF 0%,#FFFFFF 100%)" }}>
            <div className="mx-auto max-w-[860px]">
              <nav aria-label="Breadcrumb" className="flex flex-wrap items-center gap-2 text-[14px] text-slate-500">
                <Link href="/blog" className="inline-flex items-center gap-1 font-semibold text-site-blue hover:underline"><ArrowLeft className="h-4 w-4" /> Blog</Link>
                {post.section && <><span aria-hidden>/</span><Link href={`/blog?section=${post.section.slug}`} className="hover:text-site-navy">{post.section.name}</Link></>}
              </nav>
              <div className="mt-7"><SectionPill section={post.section} /></div>
              <h1 className="mt-5 text-[clamp(32px,4.2vw,52px)] font-bold leading-[1.1] tracking-[-.03em] text-site-navy">{post.title}</h1>
              {post.excerpt && <p className="mt-5 text-[19px] leading-[1.6] text-slate-600">{post.excerpt}</p>}
              <div className="mt-8 flex flex-wrap items-center justify-between gap-4 border-t border-site-navy/[.08] pt-6">
                <div className="flex items-center gap-3">
                  <span className="grid h-11 w-11 shrink-0 place-items-center rounded-full bg-site-navy text-[15px] font-bold text-white">
                    {(post.author_name || site.name).split(/\s+/).map((w) => w[0]).slice(0, 2).join("").toUpperCase()}
                  </span>
                  <div>
                    <p className="text-[15px] font-semibold text-site-navy">{post.author_name || `${site.name} team`}</p>
                    {post.author_role && <p className="mt-0.5 text-[13.5px] text-slate-500">{post.author_role}</p>}
                  </div>
                </div>
                <Byline post={{ ...post, author_name: "" }} />
              </div>
            </div>
          </header>

          {post.cover_image && (
            <div className="px-4 sm:px-8 lg:px-12">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src={post.cover_image} alt="" decoding="async" className="mx-auto aspect-[2/1] w-full max-w-[1100px] rounded-[28px] object-cover shadow-site-card" />
            </div>
          )}

          <div className="px-4 py-14 sm:px-8 lg:px-12">
            <div className="mx-auto grid max-w-[1100px] gap-12 lg:grid-cols-[minmax(0,1fr)_240px]">
              <div className="min-w-0 max-w-[740px]">
                <Markdown source={post.body} />
                {post.tags.length > 0 && (
                  <div className="mt-12 flex flex-wrap gap-2 border-t border-site-navy/[.08] pt-6">
                    {post.tags.map((t) => (
                      <Link key={t} href={`/blog?tag=${encodeURIComponent(t)}`} className="rounded-full bg-site-tint px-3 py-1.5 text-[13.5px] font-medium text-site-navy/75 hover:bg-site-blue-tint hover:text-site-blue">#{t}</Link>
                    ))}
                  </div>
                )}
                <div className="mt-8 flex flex-wrap items-center justify-between gap-4 rounded-[20px] bg-site-tint px-5 py-4">
                  <p className="text-[15px] font-semibold text-site-navy">Found this useful? Share it with your team.</p>
                  <ShareBar url={url} title={post.title} />
                </div>
              </div>
              <aside className="hidden lg:block">
                <div className="sticky top-28 space-y-8">
                  {toc.length > 1 && (
                    <div>
                      <p className="text-[12px] font-bold uppercase tracking-[.12em] text-slate-400">In this article</p>
                      <ol className="mt-3 space-y-2.5 border-l border-site-navy/10">
                        {toc.map((h) => (
                          <li key={h.id}><a href={`#${h.id}`} className="-ml-px block border-l-2 border-transparent pl-4 text-[14px] leading-snug text-slate-600 hover:border-site-blue hover:text-site-blue">{h.text}</a></li>
                        ))}
                      </ol>
                    </div>
                  )}
                  <div>
                    <p className="text-[12px] font-bold uppercase tracking-[.12em] text-slate-400">Share</p>
                    <div className="mt-3"><ShareBar url={url} title={post.title} /></div>
                  </div>
                  <div className="rounded-[20px] bg-site-navy p-5 text-white">
                    <p className="text-[16px] font-bold leading-snug">See {site.name} in your school</p>
                    <p className="mt-1.5 text-[13.5px] text-white/70">A guided demo, set around how you work.</p>
                    <Link href="/book-demo" className="mt-4 inline-flex items-center gap-1.5 rounded-full bg-site-cta px-4 py-2 text-[13.5px] font-semibold">Book a demo <ArrowRight className="h-3.5 w-3.5" /></Link>
                  </div>
                </div>
              </aside>
            </div>
          </div>
        </article>

        {(post.related ?? []).length > 0 && (
          <section className="bg-site-tint px-4 py-16 sm:px-8 lg:px-12">
            <div className="mx-auto max-w-[1240px]">
              <div className="flex items-end justify-between gap-4">
                <h2 className="text-[clamp(24px,2.6vw,32px)] font-bold tracking-[-.02em] text-site-navy">Keep reading</h2>
                <Link href="/blog" className="inline-flex items-center gap-1.5 text-[15px] font-semibold text-site-blue hover:underline">All articles <ArrowRight className="h-4 w-4" /></Link>
              </div>
              <div className="mt-8 grid gap-7 sm:grid-cols-2 lg:grid-cols-3">
                {post.related!.map((p) => <PostCard key={p.id} post={p} />)}
              </div>
            </div>
          </section>
        )}
      </main>
    </>
  );
}
