import type { CSSProperties } from "react";
import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { ArrowRight, Check } from "lucide-react";
import { Comparison } from "@/components/site/Comparison";
import { ErpFeatures } from "@/components/site/ErpFeatures";
import { RolePortals } from "@/components/site/RolePortals";
import { allProductSlugs, productBySlug, productPages } from "@/lib/products-v3";
import { LiveDemoLink, ProductDoors } from "@/components/site/ProductDoors";
import { KidsShowcase } from "@/components/site/KidsShowcase";
import { ProductFilm } from "@/components/site/ProductFilm";
import { site } from "@/lib/site";
import { filmFor } from "@/lib/product-films";

/**
 * /products/<slug> — one page per product, and the one-pager is its outline.
 *
 * The approved one-pagers (one.pdf/) are the source: promise strip, the problem
 * we solve, what it provides, why management should adopt it, value for the
 * ecosystem, the process strip and the closing line — in that order, on every
 * product, so a visitor who has read one knows how to read the next.
 *
 * One component for all five. Only the colour and the content differ, and both
 * come from lib/products-v3.ts, which is also what the nav's Products menu is
 * built from — so a link in the menu and a page that exists cannot disagree.
 */
/** Delay for an on-load entrance (.enter-left / .enter-right / .enter-rise). */
const after = (ms: number) => ({ "--enter-delay": `${ms}ms` }) as CSSProperties;

export function generateStaticParams() {
  return allProductSlugs().map((slug) => ({ slug }));
}

export async function generateMetadata({ params }: { params: Promise<{ slug: string }> }): Promise<Metadata> {
  const { slug } = await params;
  const p = productBySlug(slug);
  if (!p) return {};
  return {
    title: `${p.name} — ${p.kicker} | Skolar Bot`,
    description: p.summary,
    alternates: { canonical: `/products/${p.slug}` },
  };
}

export default async function ProductPage({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  const p = productBySlug(slug);
  if (!p) notFound();

  const others = productPages.filter((x) => x.slug !== p.slug);
  const film = filmFor(p.slug);

  /** The two-column cell grid the one-pager uses for each of its sections. */
  const Cells = ({ items, numbered = false }: { items: { title: string; body: string }[]; numbered?: boolean }) => (
    <div className="mt-8 grid gap-4 md:grid-cols-2">
      {items.map((c, i) => (
        <div
          key={c.title}
          data-reveal={i % 2 ? "right" : "left"}
          data-reveal-delay={(i % 2) * 120}
          className="rounded-[18px] border border-slate-200 bg-white p-5 lg:p-6"
        >
          <div className="flex items-start gap-3">
            <span
              className="mt-[2px] grid h-8 w-8 shrink-0 place-items-center rounded-full text-[12px] font-bold"
              style={{ background: p.tint, color: p.colour }}
            >
              {numbered ? i + 1 : <Check className="h-4 w-4" strokeWidth={3} />}
            </span>
            <div className="min-w-0">
              <h3 className="text-[16.5px] font-semibold leading-snug">{c.title}</h3>
              <p className="mt-1.5 text-[14px] leading-[1.55] text-slate-600">{c.body}</p>
            </div>
          </div>
        </div>
      ))}
    </div>
  );

  return (
    // No <Header> or <Footer> here, and no <main>: Chrome already wraps every
    // route in all three (components/layout/Chrome.tsx, which only skips the
    // routes that bring their own). Rendering them again drew the footer twice
    // at the bottom of the page, stacked a second fixed header exactly on the
    // first, and nested a <main> inside a <main>.
    //
    // pt: the shared Header is FIXED, not sticky, so it takes no space in the
    // flow — without this the breadcrumb starts underneath the wordmark. The
    // two numbers are HEADER_H in components/layout/Header.tsx.
    <div className="overflow-x-clip bg-white pt-[60px] font-[family-name:var(--font-poppins)] text-black lg:pt-[72px]">
      {/* The header band and the promise strip. */}
      {/* pb: the band below starts straight after the two buttons, and with
          no bottom padding the next section's edge cut through the "Book a
          Demo" shadow. */}
      <section className="pb-12 pt-10 lg:pb-14">
        <div className="mx-auto max-w-site px-4 sm:px-8 lg:px-12">
          <nav aria-label="Breadcrumb" className="enter-rise mb-6 text-[13px] text-slate-500">
            <Link href="/" className="hover:text-site-blue">Home</Link>
            <span className="px-2">/</span>
            <Link href="/#products" className="hover:text-site-blue">Products</Link>
            <span className="px-2">/</span>
            <span className="font-medium text-slate-700">{p.name}</span>
          </nav>

          <div className="enter overflow-hidden rounded-[24px]" style={{ background: "#13253F" }}>
            <div className="flex flex-wrap items-end justify-between gap-4 px-5 py-7 sm:px-7 sm:py-8 lg:px-10 lg:py-10">
              <div className="enter-left min-w-0" style={after(180)}>
                <h1 className="text-[clamp(32px,4.4vw,56px)] font-bold uppercase leading-[1.05] tracking-[-.02em] text-white">
                  {p.name}
                </h1>
                <p className="mt-3 text-[13px] font-medium uppercase tracking-[.14em] text-white/70">{p.kicker}</p>
              </div>
              <div className="enter-right text-left text-white/70 sm:text-right" style={after(300)}>
                <p className="text-[14px] font-bold uppercase tracking-[.1em] text-white">Skolar AI</p>
                <p className="mt-1 text-[12px]">{site.tagline}</p>
              </div>
            </div>
            <div className="px-5 pb-7 sm:px-7 sm:pb-8 lg:px-10">
              <div className="enter-rise rounded-[14px] px-5 py-5 sm:px-6" style={{ background: p.tint, ...after(420) }}>
                <p className="text-[17px] font-semibold" style={{ color: "#13253F" }}>{p.promise}</p>
                <p className="mt-2 max-w-[900px] text-[14.5px] leading-[1.55] text-slate-700">{p.summary}</p>
              </div>
            </div>
          </div>

          <div className="enter-rise mt-7 flex flex-wrap items-center gap-4" style={after(540)}>
            <a
              href="/#demo"
              className="sb-press inline-flex w-full items-center justify-center gap-2 rounded-full px-8 py-3.5 text-[17px] font-medium text-white transition-transform hover:-translate-y-[2px] sm:w-auto"
              style={{ background: p.colour, boxShadow: `0 14px 30px -10px ${p.colour}` }}
            >
              Book a Demo <ArrowRight className="h-5 w-5" />
            </a>
            {/* Down to this product's own sign-ins, not the hub: the hub
                listed the ERP's four portals and nothing else, so "Live
                Demo" on the Tutor page opened the ERP. AI Labs, with one
                app and nothing to choose, goes straight into it. */}
            <LiveDemoLink
              slug={p.slug}
              className="sb-press inline-flex w-full items-center justify-center rounded-full border border-slate-200 px-8 py-3.5 text-[17px] transition-colors hover:border-slate-400 sm:w-auto"
            />
          </div>
        </div>
      </section>

      {/* Kids Tutor is the one product a visitor can see working without an
          account, so its page shows the live app before describing it. */}
      {p.slug === "kids-tutor" && <KidsShowcase />}

      {/* The film, where there is one: the promise at the top of this page
          kept, shown rather than described, before the page starts
          explaining it. Which products have one is lib/product-films.ts. */}
      {film && <ProductFilm film={film} />}

      {/* Where you sign in to THIS product. The page described each one at
          length and then offered one shared "Live Demo" button that opened
          the ERP, whichever product you were reading about. */}
      <section id="try" className="scroll-mt-24 py-14" style={{ background: "#FAFBFE" }}>
        <div className="mx-auto max-w-site px-4 sm:px-8 lg:px-12">
          <h2 data-reveal="rise" className="text-[clamp(24px,2.8vw,36px)] font-bold tracking-[-.02em]">Try {p.name}</h2>
          <p data-reveal="up" data-reveal-delay="120" className="mt-3 max-w-[760px] text-[15.5px] leading-[1.55] text-slate-600">
            Open it and look around — no sign-up.
          </p>
          <div data-reveal="up" data-reveal-delay="220">
            <ProductDoors slug={p.slug} className="mt-8" />
          </div>
        </div>
      </section>

      <section className="py-14">
        <div className="mx-auto max-w-site px-4 sm:px-8 lg:px-12">
          <h2 data-reveal="rise" className="text-[clamp(24px,2.8vw,36px)] font-bold tracking-[-.02em]">The problem we solve</h2>
          <Cells items={p.problem} />
        </div>
      </section>

      <section className="py-14" style={{ background: "#FAFBFE" }}>
        <div className="mx-auto max-w-site px-4 sm:px-8 lg:px-12">
          <h2 data-reveal="rise" className="text-[clamp(24px,2.8vw,36px)] font-bold tracking-[-.02em]">What {p.name} provides</h2>
          <Cells items={p.provides} />
        </div>
      </section>

      <section className="py-14">
        <div className="mx-auto max-w-site px-4 sm:px-8 lg:px-12">
          <h2 data-reveal="rise" className="text-[clamp(24px,2.8vw,36px)] font-bold tracking-[-.02em]">
            Why school management &amp; principals should adopt it
          </h2>
          <Cells items={p.adopt} numbered />
        </div>
      </section>

      <section className="py-14" style={{ background: "#FAFBFE" }}>
        <div className="mx-auto max-w-site px-4 sm:px-8 lg:px-12">
          <h2 data-reveal="rise" className="text-[clamp(24px,2.8vw,36px)] font-bold tracking-[-.02em]">Value for the school ecosystem</h2>
          <div data-reveal="up" className="mt-8 overflow-hidden rounded-[18px] border border-slate-200 bg-white">
            {p.value.map((v, i) => (
              <div
                key={v.who}
                className={`grid gap-1 px-6 py-5 sm:grid-cols-[160px_1fr] sm:gap-6 ${i > 0 ? "border-t border-slate-100" : ""}`}
              >
                <span className="text-[13px] font-bold uppercase tracking-[.1em]" style={{ color: p.colour }}>
                  {v.who}
                </span>
                <span className="text-[14.5px] leading-[1.55] text-slate-700">{v.gets.join("  ·  ")}</span>
              </div>
            ))}
          </div>

          {/* The process strip, drawn as the path the principal portal's
              school-setup wizard uses — same chevrons, same notch tucked
              under the previous point. Here it says who does each step and
              what happens there, rather than Done / To do: on a marketing
              page there is no progress to report, only a sequence to show.
              Below lg the chevrons would be unreadable, so it becomes a
              plain numbered list. */}
          <ol className="mt-6 hidden items-stretch lg:flex">
            {p.flow.map((f, i) => {
              const first = i === 0;
              const last = i === p.flow.length - 1;
              const clip = first
                ? "polygon(0 0, calc(100% - 12px) 0, 100% 50%, calc(100% - 12px) 100%, 0 100%)"
                : last
                  ? "polygon(0 0, 100% 0, 100% 100%, 0 100%, 12px 50%)"
                  : "polygon(0 0, calc(100% - 12px) 0, 100% 50%, calc(100% - 12px) 100%, 0 100%, 12px 50%)";
              return (
                <li key={f.step} data-reveal="right" data-reveal-delay={i * 100} className={`min-w-0 flex-1 ${first ? "" : "-ml-2"}`}>
                  <div
                    style={{ clipPath: clip, background: p.tint }}
                    className={`flex h-[84px] w-full items-center gap-2.5 ${first ? "pl-4" : "pl-[26px]"} ${last ? "pr-4" : "pr-[20px]"}`}
                  >
                    <span
                      className="grid h-[22px] w-[22px] shrink-0 place-items-center rounded-full text-[11px] font-semibold text-white"
                      style={{ background: p.colour }}
                    >
                      {i + 1}
                    </span>
                    <span className="min-w-0">
                      <span className="block truncate text-[13.5px] font-semibold leading-4 text-ink-900">
                        {f.step}
                      </span>
                      <span className="block truncate text-[11px] font-semibold uppercase tracking-[.08em]" style={{ color: p.colour }}>
                        {f.who}
                      </span>
                      <span className="mt-0.5 block text-[11.5px] leading-[1.3] text-slate-600">{f.what}</span>
                    </span>
                  </div>
                </li>
              );
            })}
          </ol>

          <ol className="mt-6 overflow-hidden rounded-[16px] border border-slate-200 bg-white lg:hidden">
            {p.flow.map((f, i) => (
              <li key={f.step} data-reveal="up" data-reveal-index={i} className={`flex items-start gap-3 px-5 py-4 ${i > 0 ? "border-t border-slate-100" : ""}`}>
                <span
                  className="mt-[2px] grid h-[22px] w-[22px] shrink-0 place-items-center rounded-full text-[11px] font-semibold text-white"
                  style={{ background: p.colour }}
                >
                  {i + 1}
                </span>
                <span className="min-w-0">
                  <span className="text-[14px] font-semibold">{f.step}</span>
                  <span className="ml-2 text-[11px] font-semibold uppercase tracking-[.08em]" style={{ color: p.colour }}>
                    {f.who}
                  </span>
                  <span className="mt-0.5 block text-[13px] leading-[1.45] text-slate-600">{f.what}</span>
                </span>
              </li>
            ))}
          </ol>
        </div>
      </section>

      <section className="py-14">
        <div className="mx-auto max-w-site px-4 sm:px-8 lg:px-12">
          <blockquote
            data-reveal="zoom"
            className="rounded-[18px] px-8 py-9 text-center text-[clamp(19px,2.4vw,27px)] font-semibold leading-snug"
            style={{ background: p.tint, color: "#13253F" }}
          >
            “{p.quote}”
          </blockquote>

          {p.art && (
            // eslint-disable-next-line @next/next/no-img-element
            <img
              src={p.art.src}
              srcSet={p.art.srcSet}
              sizes="(max-width: 1024px) 100vw, 700px"
              width={p.art.width}
              height={p.art.height}
              loading="lazy"
              decoding="async"
              alt=""
              data-reveal="up"
              data-reveal-delay="150"
              className="mx-auto mt-10 w-full max-w-[700px] rounded-[20px]"
            />
          )}
        </div>
      </section>

      {/* The three sections the homepage used to carry. They describe the
          ERP and nothing else, so they belong to a reader who has asked for
          the ERP rather than to everyone who lands on skolarbot.com. */}
      {p.slug === "erp" && (
        <>
          <ErpFeatures />
          <RolePortals />
          <Comparison />
        </>
      )}

      <section className="pb-20">
        <div className="mx-auto max-w-site px-4 sm:px-8 lg:px-12">
          <div data-reveal="up" className="rounded-[24px] border border-slate-200 p-7 lg:p-9">
            <h2 className="text-[22px] font-bold tracking-[-.01em]">The rest of the ecosystem</h2>
            <p className="mt-2 text-[14px] text-slate-600">
              {p.name} is part of the Skolar AI ecosystem — one login, one set of records, one assistant.
            </p>
            <div className="mt-6 grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
              {others.map((o, i) => (
                <Link
                  key={o.slug}
                  href={`/products/${o.slug}`}
                  data-reveal="up"
                  data-reveal-delay={150 + i * 90}
                  className="group flex items-center gap-3 rounded-[14px] border border-slate-200 px-4 py-3.5 transition-colors hover:border-slate-400"
                >
                  <span className="grid h-9 w-9 shrink-0 place-items-center rounded-[10px]" style={{ background: o.tint, color: o.colour }}>
                    <o.Icon className="h-4 w-4" strokeWidth={2.2} />
                  </span>
                  <span className="min-w-0 text-[14px] font-medium">{o.name}</span>
                  <ArrowRight className="ml-auto h-4 w-4 shrink-0 text-slate-400 transition-transform group-hover:translate-x-0.5" />
                </Link>
              ))}
            </div>
          </div>
        </div>
      </section>
    </div>
  );
}
