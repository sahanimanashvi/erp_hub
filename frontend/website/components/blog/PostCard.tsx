import Link from "next/link";
import { ArrowRight, CalendarDays, Clock, UserRound } from "lucide-react";
import { postDate, sectionAccent, type BlogPostSummary, type BlogSection } from "@/lib/blog";

/** The post's cover, or — when it has none — a panel in its section's colour, so a grid never shows a hole. */
export function Cover({ post, sections, className = "" }: { post: BlogPostSummary; sections?: BlogSection[]; className?: string }) {
  const a = sectionAccent(post.section, sections);
  if (post.cover_image) {
    return (
      // eslint-disable-next-line @next/next/no-img-element
      <img src={post.cover_image} alt="" loading="lazy" decoding="async"
        className={`h-full w-full object-cover transition-transform duration-500 group-hover:scale-[1.03] ${className}`} />
    );
  }
  return (
    <div className={`relative grid h-full w-full place-items-center overflow-hidden ${className}`}
      style={{ background: `linear-gradient(135deg, ${a.bg}, #ffffff 70%)` }}>
      <div className="absolute -right-10 -top-10 h-40 w-40 rounded-full opacity-20" style={{ background: a.fg }} />
      <div className="absolute -bottom-14 -left-8 h-36 w-36 rounded-full opacity-10" style={{ background: a.fg }} />
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img src="/skolarbot-mark.png" alt="" className="relative h-14 w-14 object-contain opacity-80" loading="lazy" decoding="async" />
    </div>
  );
}

export function SectionPill({ section, sections }: { section: BlogSection | null; sections?: BlogSection[] }) {
  if (!section) return null;
  const a = sectionAccent(section, sections);
  return (
    <span className="inline-flex items-center rounded-full px-3 py-1 text-[12px] font-semibold uppercase tracking-[.08em]"
      style={{ color: a.fg, background: a.bg }}>
      {section.name}
    </span>
  );
}

export function Byline({ post, light = false }: { post: BlogPostSummary; light?: boolean }) {
  const muted = light ? "text-white/75" : "text-slate-500";
  return (
    <div className={`flex flex-wrap items-center gap-x-2 gap-y-1 text-[13.5px] ${muted}`}>
      {post.author_name && <span className={`font-semibold ${light ? "text-white" : "text-site-navy"}`}>{post.author_name}</span>}
      {post.author_name && <span aria-hidden>·</span>}
      <time dateTime={post.published_at ?? undefined}>{postDate(post.published_at)}</time>
      <span aria-hidden>·</span>
      <span className="inline-flex items-center gap-1"><Clock className="h-3.5 w-3.5" />{post.reading_minutes} min read</span>
    </div>
  );
}

/** The grid card: cover, section, title, summary, then date and reading time. */
export function PostCard({ post, sections }: { post: BlogPostSummary; sections?: BlogSection[] }) {
  const a = sectionAccent(post.section, sections);
  return (
    <Link href={`/blog/${post.slug}`}
      className="group flex h-full flex-col overflow-hidden rounded-[20px] border border-site-navy/[.07] bg-white shadow-[0_10px_36px_rgba(11,27,58,.06)] transition duration-300 hover:-translate-y-1 hover:shadow-site-card">
      <div className="aspect-[16/9] overflow-hidden bg-site-tint"><Cover post={post} sections={sections} /></div>
      <div className="flex flex-1 flex-col p-5 sm:p-6">
        {post.section && (
          <span className="self-start rounded-full px-3 py-1 text-[12.5px] font-semibold" style={{ color: a.fg, background: a.bg }}>
            {post.section.name}
          </span>
        )}
        <h3 className="mt-3 text-[19px] font-bold leading-[1.3] tracking-[-.01em] text-site-navy group-hover:text-brand-600">{post.title}</h3>
        {post.excerpt && <p className="mt-2.5 line-clamp-3 text-[14.5px] leading-[1.6] text-slate-600">{post.excerpt}</p>}
        <div className="mt-auto flex flex-wrap items-center gap-x-2 gap-y-1 pt-5 text-[13px] text-slate-500">
          <span className="inline-flex items-center gap-1.5"><CalendarDays className="h-4 w-4" />
            <time dateTime={post.published_at ?? undefined}>{postDate(post.published_at)}</time></span>
          <span aria-hidden>·</span>
          <span className="inline-flex items-center gap-1.5"><Clock className="h-4 w-4" />{post.reading_minutes} min read</span>
        </div>
      </div>
    </Link>
  );
}

/** The newest (or featured) post, across the top of /blog. */
export function FeaturedPost({ post, sections }: { post: BlogPostSummary; sections?: BlogSection[] }) {
  const href = `/blog/${post.slug}`;
  return (
    <article className="group relative mt-8 grid overflow-hidden rounded-[28px] border border-brand-600/10 bg-gradient-to-br from-white via-white to-[#EAF1FF] shadow-site-card lg:grid-cols-[1fr_1.05fr]">
      {/* Soft wave in the corner, behind the text. */}
      <div aria-hidden className="pointer-events-none absolute -bottom-24 -right-16 h-64 w-[420px] rotate-[-12deg] rounded-[50%] bg-brand-600/[.07]" />
      <Link href={href} tabIndex={-1} aria-hidden className="relative block aspect-[16/9] overflow-hidden lg:aspect-auto lg:min-h-[400px]">
        {/* The cover's curved right edge, with a pale band just outside it (wide screens only). */}
        <div className="absolute inset-0 lg:[clip-path:ellipse(100%_125%_at_0%_50%)] lg:bg-brand-600/10" />
        <div className="absolute inset-0 lg:[clip-path:ellipse(96%_125%_at_0%_50%)]"><Cover post={post} sections={sections} /></div>
      </Link>
      <div className="relative flex flex-col justify-center p-7 sm:p-10">
        <div className="flex flex-wrap items-center gap-2">
          <span className="rounded-lg bg-site-orange-tint px-3 py-1 text-[12.5px] font-bold uppercase tracking-[.06em] text-site-orange-dark">
            {post.featured ? "Featured" : "Latest"}
          </span>
          {post.section && <SectionPill section={post.section} sections={sections} />}
        </div>
        <h2 className="mt-4 text-[clamp(26px,2.8vw,40px)] font-bold leading-[1.15] tracking-[-.02em] text-site-navy">
          <Link href={href} className="hover:text-brand-600">{post.title}</Link>
        </h2>
        <div className="mt-4 flex flex-wrap items-center gap-x-3 gap-y-2 text-[14.5px] text-slate-500">
          {post.author_name && (
            <span className="inline-flex items-center gap-2 font-semibold text-site-navy">
              <span className="grid h-8 w-8 place-items-center rounded-full bg-brand-600/10 text-brand-600"><UserRound className="h-4 w-4" /></span>
              {post.author_name}
            </span>
          )}
          {post.author_name && <span aria-hidden>·</span>}
          <span className="inline-flex items-center gap-1.5"><CalendarDays className="h-4 w-4" />
            <time dateTime={post.published_at ?? undefined}>{postDate(post.published_at)}</time></span>
          <span aria-hidden>·</span>
          <span className="inline-flex items-center gap-1.5"><Clock className="h-4 w-4" />{post.reading_minutes} min read</span>
        </div>
        {post.excerpt && <p className="mt-4 line-clamp-3 max-w-[560px] text-[16.5px] leading-[1.6] text-slate-600">{post.excerpt}</p>}
        <div className="mt-7">
          <Link href={href}
            className="inline-flex items-center gap-2 rounded-full bg-brand-600 px-6 py-3 text-[15.5px] font-semibold text-white shadow-[0_12px_28px_-10px_rgba(0,84,248,.7)] transition hover:bg-brand-700">
            Read article <ArrowRight className="h-4 w-4 transition group-hover:translate-x-0.5" />
          </Link>
        </div>
      </div>
    </article>
  );
}
