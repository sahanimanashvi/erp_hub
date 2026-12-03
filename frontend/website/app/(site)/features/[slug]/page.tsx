import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import {
  ArrowLeft,
  ArrowRight,
  ArrowUpRight,
  Boxes,
  Check,
  Cloud,
  ExternalLink,
  Gem,
  Layers,
  Rocket,
  ShieldCheck,
  Sparkles,
  TrendingUp,
  Zap,
} from "lucide-react";
import { Container, Reveal } from "@/components/ui/primitives";
import { FaqSection } from "@/components/FaqSection";
import { AiExplainer } from "@/components/AiExplainer";
import { SHOW_PRICES } from "@/lib/pricing";
import { ProductFilm } from "@/components/site/ProductFilm";
import { films } from "@/lib/product-films";
import { moduleCategoryMeta, modules } from "@/lib/site";
import { visibleFaqs } from "@/seo/faqs";
import { featureMeta } from "@/seo/feature-meta";
import { FeaturePageSchema } from "@/seo/structured-data";
import {
  allFeatureSlugs,
  featureBySlug,
  featureHref,
  headlineFor,
  mockFor,
  relatedFeatures,
  themeFor,
  type CategoryTheme,
  type DashboardMock,
} from "@/lib/features";

// The set of features is fixed at build time — pre-render every /features/<slug>.
export function generateStaticParams() {
  return allFeatureSlugs().map((slug) => ({ slug }));
}

export async function generateMetadata({
  params,
}: {
  params: Promise<{ slug: string }>;
}): Promise<Metadata> {
  const { slug } = await params;
  const feature = featureBySlug(slug);
  if (!feature) return { title: "Feature not found — Skolar Bot" };
  const { module: m, content } = feature;
  // Pages written for search carry their own title and description
  // (seo/feature-meta.ts); the rest fall back to the module's own words.
  const seo = featureMeta[slug];
  const title = seo?.title ?? `${m.title} — School ERP Feature`;
  const description = seo?.description ?? content.tagline;
  return {
    title,
    description,
    alternates: { canonical: `/features/${slug}` },
    openGraph: { title, description, type: "website", url: `/features/${slug}` },
  };
}

// Faint dotted texture — theme-agnostic, so it works over any accent wash.
const DOT_PATTERN: React.CSSProperties = {
  backgroundImage: "radial-gradient(currentColor 1px, transparent 1px)",
  backgroundSize: "22px 22px",
};

// Why-the-platform strip: constant across features, tinted per category.
const PLATFORM_POINTS = [
  { icon: Layers, title: "Connected", body: "Shares one set of student & staff records." },
  { icon: ShieldCheck, title: "Secure", body: "Role-based access on every portal." },
  { icon: Zap, title: "Real-time", body: "Changes are live the moment they're saved." },
  { icon: Cloud, title: "Cloud-based", body: "Reach it from any device, anywhere." },
];

/** Split a title so the last word can carry the accent colour. */
function splitTitle(title: string): { head: string; tail: string } {
  const parts = title.trim().split(" ");
  if (parts.length === 1) return { head: "", tail: title };
  return { head: parts.slice(0, -1).join(" "), tail: parts[parts.length - 1]! };
}

/** A stylised product-window illustration, tinted to the category.
 *
 *  The glyph on its canvas is the module's own icon on a tinted tile. It was
 *  the module's emoji when one existed (moduleEmoji), which is a picture the
 *  product does not control: it renders in a different art style on every
 *  platform, and the UI rule here is that there are no emoji in the interface.
 */
function HeroMock({
  t,
  mock,
  Icon,
}: {
  t: CategoryTheme;
  mock: DashboardMock;
  Icon: (typeof modules)[number]["icon"];
}) {
  return (
    <div className="relative mx-auto w-full max-w-md">
      {/* main app window */}
      <div className="relative overflow-hidden rounded-2xl bg-white shadow-xl ring-1 ring-slate-100">
        {/* window chrome */}
        <div className="flex items-center gap-1.5 border-b border-slate-100 bg-slate-50/80 px-4 py-3">
          <span className="h-2.5 w-2.5 rounded-full bg-rose-300" />
          <span className="h-2.5 w-2.5 rounded-full bg-amber-300" />
          <span className="h-2.5 w-2.5 rounded-full bg-emerald-300" />
          <span className="ml-3 flex h-5 flex-1 items-center rounded-md bg-white px-2 text-[9px] font-medium text-slate-400 ring-1 ring-slate-100">
            app.skolar.ai
          </span>
        </div>
        <div className="flex">
          {/* sidebar */}
          <div className={`hidden w-[30%] shrink-0 bg-gradient-to-b ${t.emblemTile} p-3 sm:block`}>
            <div className="mb-4 flex items-center gap-1.5">
              <span className="grid h-5 w-5 place-items-center rounded-md bg-white/25 text-[9px]">◆</span>
              <span className="text-[10px] font-bold text-white">Skolar Bot</span>
            </div>
            {mock.nav.map((item, n) => (
              <div
                key={item}
                className={`mb-1 flex items-center gap-1.5 rounded-md px-1.5 py-1 text-[9px] font-medium ${
                  n === 0 ? "bg-white/90 text-slate-800 shadow-sm" : "text-white/80"
                }`}
              >
                <span className={`h-1.5 w-1.5 rounded-full ${n === 0 ? t.overviewBar : "bg-white/40"}`} />
                <span className="truncate">{item}</span>
              </div>
            ))}
          </div>
          {/* content */}
          <div className="flex-1 p-3.5">
            {/* stat tiles */}
            <div className="grid grid-cols-2 gap-2.5">
              {mock.stats.map((s) => (
                <div key={s.label} className="rounded-lg border border-slate-100 bg-white p-2.5 shadow-sm">
                  <p className="text-[9px] font-medium text-slate-400">{s.label}</p>
                  <p className="mt-0.5 text-base font-extrabold leading-none text-slate-900">{s.value}</p>
                  {s.delta && (
                    <p className="mt-1 inline-flex items-center gap-0.5 text-[9px] font-bold text-emerald-500">
                      <TrendingUp className="h-2.5 w-2.5" /> {s.delta}
                    </p>
                  )}
                </div>
              ))}
            </div>
            {/* hero glyph on a "canvas" */}
            <div className={`relative mt-2.5 grid h-24 place-items-center overflow-hidden rounded-xl bg-gradient-to-br ${t.emblemPanel}`}>
              <div className={`pointer-events-none absolute inset-0 ${t.accentText} opacity-[0.08]`} style={DOT_PATTERN} />
              <span className="absolute left-2.5 top-2 text-[9px] font-semibold text-slate-500">{mock.chart}</span>
              <span className={`relative grid h-14 w-14 -rotate-6 place-items-center rounded-2xl bg-gradient-to-br ${t.emblemTile} text-white shadow-lg`}>
                <Icon className="h-7 w-7" />
              </span>
            </div>
            {/* chart */}
            <div className="mt-2.5">
              <div className="flex h-14 items-end gap-1.5 border-b border-slate-100 pb-px">
                {mock.bars.map((h, n) => (
                  <div key={n} className={`flex-1 rounded-t bg-gradient-to-t ${t.benefitBar} ${n === mock.bars.length - 1 ? "" : "opacity-70"}`} style={{ height: `${Math.max(12, h * 0.5)}px` }} />
                ))}
              </div>
              <div className="mt-1.5 flex justify-between text-[8px] font-medium text-slate-400">
                <span>Mon</span><span>Tue</span><span>Wed</span><span>Thu</span><span>Fri</span><span>Sat</span><span>Sun</span>
              </div>
            </div>
          </div>
        </div>
      </div>

      {/* floating badge — modules */}
      <div className="absolute -right-4 -top-5 flex items-center gap-2.5 rounded-2xl border border-slate-100 bg-white/95 px-4 py-3 shadow-lg backdrop-blur">
        <span className={`grid h-9 w-9 place-items-center rounded-xl ${t.benefitTile}`}>
          <Boxes className="h-5 w-5" />
        </span>
        <div>
          <p className={`text-lg font-extrabold leading-none ${t.accentText}`}>{modules.length}+</p>
          <p className="mt-0.5 text-[11px] font-medium text-slate-500">Connected Modules</p>
        </div>
      </div>

      {/* floating badge — trust */}
      <div className="absolute -bottom-5 -left-4 flex items-center gap-2.5 rounded-2xl border border-slate-100 bg-white/95 px-4 py-3 shadow-lg backdrop-blur">
        <span className={`grid h-9 w-9 place-items-center rounded-xl ${t.benefitTile}`}>
          <ShieldCheck className="h-5 w-5" />
        </span>
        <div>
          <p className="text-sm font-bold leading-none text-slate-800">Secure &amp; Scalable</p>
          <p className="mt-0.5 text-[11px] font-medium text-slate-500">Always available</p>
        </div>
      </div>
    </div>
  );
}

export default async function FeaturePage({
  params,
}: {
  params: Promise<{ slug: string }>;
}) {
  const { slug } = await params;
  const feature = featureBySlug(slug);
  if (!feature) notFound();

  const { module: m, content, portalPath } = feature;
  const Icon = m.icon;
  const catMeta = moduleCategoryMeta[m.category];
  const related = relatedFeatures(m.title);
  const t = themeFor(m.category);
  const mock = mockFor(m.category);
  const seo = featureMeta[slug];
  // The H1 carries the search phrase where one has been written; a two-letter
  // module name ("LMS") tells a search engine nothing.
  const { head, tail } = splitTitle(seo?.h1 ?? m.title);
  const pageName = seo?.seoName ?? m.title;
  const faqs = visibleFaqs(slug);

  return (
    <div className="bg-white">
      <FeaturePageSchema
        name={pageName}
        description={seo?.description ?? content.tagline}
        path={`/features/${slug}`}
        featureList={content.capabilities}
        faqs={faqs}
      />
      {/* ---- Hero ---- */}
      <section className={`relative overflow-hidden bg-gradient-to-b ${t.heroGrad} pt-28 pb-24`}>
        {/* dotted texture */}
        <div className={`pointer-events-none absolute inset-0 ${t.accentText} opacity-[0.07]`} style={DOT_PATTERN} />
        <div className={`pointer-events-none absolute -right-40 top-10 h-96 w-96 rounded-full ${t.blobA} blur-3xl`} />
        <div className={`pointer-events-none absolute -left-40 top-44 h-80 w-80 rounded-full ${t.blobB} blur-3xl`} />
        <Container className="relative">
          {/* breadcrumb */}
          {/* Matches the BreadcrumbList above: every crumb with a link is a
              real page, and the category (which has no page) is the chip
              below rather than a dead middle crumb. */}
          <nav aria-label="Breadcrumb" className="flex flex-wrap items-center gap-2 text-sm text-slate-500">
            <Link href="/" className="transition-colors hover:text-slate-800">
              Home
            </Link>
            <span>/</span>
            <Link href="/features" className="transition-colors hover:text-slate-800">
              Features
            </Link>
            <span>/</span>
            <span className="font-medium text-slate-700">{pageName}</span>
          </nav>

          <div className="mt-8 grid items-center gap-12 lg:grid-cols-[1.05fr_0.95fr]">
            {/* left: copy */}
            <div>
              <span className={`inline-flex items-center gap-1.5 rounded-full px-3 py-1 text-xs font-bold uppercase tracking-wider ${t.chip}`}>
                {catMeta?.icon && <catMeta.icon className="h-3.5 w-3.5" />}
                {m.category}
              </span>
              <h1 className="mt-5 text-4xl font-bold tracking-tight text-slate-900 sm:text-5xl lg:text-6xl">
                {head && <span>{head} </span>}
                <span className={t.accentText}>{tail}</span>
              </h1>
              <p className="mt-4 max-w-xl text-lg text-slate-600">{content.tagline}</p>

              <div className="mt-8 flex flex-wrap items-center gap-3">
                <Link
                  href="/book-demo"
                  className="inline-flex items-center gap-2 rounded-xl bg-brand-600 px-5 py-3 text-sm font-semibold text-white shadow-sm transition hover:bg-brand-700"
                >
                  Book a demo <ArrowRight className="h-4 w-4" />
                </Link>
                {portalPath ? (
                  <a
                    href={portalPath}
                    className="inline-flex items-center gap-2 rounded-xl border border-slate-200 bg-white/80 px-5 py-3 text-sm font-semibold text-slate-700 backdrop-blur transition hover:border-slate-300 hover:text-slate-900"
                  >
                    Launch live module <ExternalLink className="h-4 w-4" />
                  </a>
                ) : (
                  <span className="inline-flex items-center gap-2 rounded-xl border border-slate-200 bg-white/60 px-5 py-3 text-sm font-semibold text-slate-400">
                    <Sparkles className="h-4 w-4" /> Coming soon
                  </span>
                )}
              </div>

              {/* capability pills — a quick taste in the hero */}
              <div className="mt-8 flex flex-wrap gap-2.5">
                {content.capabilities.slice(0, 4).map((c) => (
                  <span
                    key={c}
                    className="inline-flex items-center gap-2 rounded-xl border border-slate-200/70 bg-white/80 px-3 py-2 text-xs font-medium text-slate-600 shadow-sm backdrop-blur"
                  >
                    <span className={`grid h-5 w-5 shrink-0 place-items-center rounded-md ${t.benefitTile}`}>
                      <Check className="h-3 w-3" />
                    </span>
                    {c}
                  </span>
                ))}
              </div>
            </div>

            {/* right: product mock */}
            <Reveal>
              <HeroMock t={t} mock={mock} Icon={Icon} />
            </Reveal>
          </div>
        </Container>
      </section>

      {/* The Smart Board is the one module with a film of itself. It goes
          straight under the hero, where the mock on the right is a drawing of
          the board and this is the board. /products/master carries the same
          component. */}
      {slug === "smart-board" && <ProductFilm film={films.master} />}

      {/* ---- Overview ---- */}
      <section className="relative py-20">
        <Container>
          <div className="grid items-stretch gap-8 lg:grid-cols-[1.4fr_1fr]">
            {/* overview panel */}
            <div className={`relative overflow-hidden rounded-3xl border border-slate-100 bg-gradient-to-br ${t.overviewPanel} to-white p-8 shadow-soft sm:p-10`}>
              <div className={`pointer-events-none absolute inset-0 ${t.accentText} opacity-[0.05]`} style={DOT_PATTERN} />
              <div className="relative flex gap-5">
                <span className={`mt-1 w-1.5 shrink-0 rounded-full ${t.overviewBar}`} />
                <div>
                  <p className={`text-sm font-bold uppercase tracking-[0.14em] ${t.eyebrow}`}>Overview</p>
                  <h2 className="mt-3 text-2xl font-bold tracking-tight text-slate-900 sm:text-3xl">
                    {headlineFor(m.title)}
                  </h2>
                  <p className="mt-4 text-lg leading-relaxed text-slate-700">{content.overview}</p>
                </div>
              </div>
            </div>

            {/* at-a-glance card */}
            <div className="flex flex-col justify-center gap-5 rounded-3xl border border-slate-100 bg-white p-8 shadow-soft">
              <div className="flex items-center gap-3">
                <span className={`grid h-12 w-12 shrink-0 place-items-center rounded-2xl bg-gradient-to-br ${t.emblemTile} text-white shadow-sm`}>
                  <Icon className="h-6 w-6" />
                </span>
                <div>
                  <p className="text-xs font-semibold uppercase tracking-wider text-slate-400">Category</p>
                  <p className="font-bold text-slate-900">{m.category}</p>
                </div>
              </div>
              <div className="h-px bg-slate-100" />
              <div className="grid grid-cols-3 gap-4">
                <div>
                  <Gem className={`h-5 w-5 ${t.accentText}`} />
                  <p className={`mt-2 text-2xl font-extrabold ${t.accentText}`}>{content.benefits.length}</p>
                  <p className="text-xs font-semibold text-slate-700">Key benefits</p>
                  <p className="text-[11px] text-slate-400">high-impact</p>
                </div>
                <div>
                  <Rocket className={`h-5 w-5 ${t.accentText}`} />
                  <p className={`mt-2 text-2xl font-extrabold ${t.accentText}`}>{content.capabilities.length}</p>
                  <p className="text-xs font-semibold text-slate-700">Capabilities</p>
                  <p className="text-[11px] text-slate-400">powerful</p>
                </div>
                <div>
                  <Layers className={`h-5 w-5 ${t.accentText}`} />
                  <p className={`mt-2 text-2xl font-extrabold ${t.accentText}`}>{modules.length}+</p>
                  <p className="text-xs font-semibold text-slate-700">Modules</p>
                  <p className="text-[11px] text-slate-400">and growing</p>
                </div>
              </div>
            </div>
          </div>
        </Container>
      </section>

      {/* ---- Benefits ---- */}
      <section className="relative overflow-hidden bg-slate-50 py-20">
        <div className={`pointer-events-none absolute inset-0 ${t.accentText} opacity-[0.04]`} style={DOT_PATTERN} />
        <Container className="relative">
          <div className="mx-auto max-w-2xl text-center">
            <p className={`text-sm font-bold uppercase tracking-[0.14em] ${t.eyebrow}`}>Why schools choose it</p>
            <h2 className="mt-3 text-3xl font-bold tracking-tight text-slate-900 sm:text-4xl">
              What {m.title} changes, day to day
            </h2>
          </div>
          <div className="mt-12 grid gap-6 md:grid-cols-3">
            {content.benefits.map((b, i) => (
              <Reveal key={b.title} delay={i * 0.05}>
                <div className="group relative flex h-full flex-col overflow-hidden rounded-2xl border border-slate-100 bg-white p-7 shadow-soft transition hover:-translate-y-1 hover:shadow-xl">
                  <span className={`absolute inset-x-0 top-0 h-1.5 bg-gradient-to-r ${t.benefitBar}`} />
                  <div className="flex items-center justify-between">
                    <span className={`grid h-11 w-11 place-items-center rounded-xl ${t.benefitTile}`}>
                      <Check className="h-5 w-5" />
                    </span>
                    <span className="text-3xl font-black text-slate-100 transition-colors group-hover:text-slate-200">
                      {String(i + 1).padStart(2, "0")}
                    </span>
                  </div>
                  <h3 className="mt-5 text-lg font-bold text-slate-900">{b.title}</h3>
                  <p className="mt-2 text-sm leading-relaxed text-slate-600">{b.desc}</p>
                </div>
              </Reveal>
            ))}
          </div>
        </Container>
      </section>

      {/* ---- Capabilities ---- */}
      <section className={`relative overflow-hidden ${t.capPanel} py-20`}>
        <Container className="relative">
          <div className="grid gap-12 lg:grid-cols-[0.9fr_1.1fr]">
            <div>
              <p className={`text-sm font-bold uppercase tracking-[0.14em] ${t.eyebrow}`}>What&rsquo;s included</p>
              <h2 className="mt-3 text-3xl font-bold tracking-tight text-slate-900">
                Everything you need, in one module
              </h2>
              <p className="mt-4 text-slate-600">
                {m.title} is part of the connected Skolar platform — it shares the same
                student, staff and academic records as every other module, so nothing is
                entered twice.
              </p>
              <div className="mt-8 flex flex-wrap gap-3">
                <Link
                  href="/demo"
                  className="inline-flex items-center gap-2 rounded-xl bg-brand-600 px-5 py-3 text-sm font-semibold text-white shadow-sm transition hover:bg-brand-700"
                >
                  See it in a demo <ArrowRight className="h-4 w-4" />
                </Link>
                {portalPath && (
                  <a
                    href={portalPath}
                    className="inline-flex items-center gap-2 rounded-xl border border-slate-200 bg-white px-5 py-3 text-sm font-semibold text-slate-700 transition hover:border-slate-300 hover:text-slate-900"
                  >
                    Open the module <ArrowUpRight className="h-4 w-4" />
                  </a>
                )}
              </div>
            </div>
            <ul className="grid gap-3 sm:grid-cols-2">
              {content.capabilities.map((c, i) => (
                <li
                  key={c}
                  className="flex items-center gap-3 rounded-xl border border-slate-100 bg-white p-4 shadow-soft"
                >
                  <span className={`grid h-8 w-8 shrink-0 place-items-center rounded-lg text-xs font-bold ${t.capNum}`}>
                    {String(i + 1).padStart(2, "0")}
                  </span>
                  <span className="text-sm font-medium text-slate-700">{c}</span>
                </li>
              ))}
            </ul>
          </div>
        </Container>
      </section>

      {/* ---- Platform strip ---- */}
      <section className="py-20">
        <Container>
          <div className="rounded-3xl border border-slate-100 bg-white p-8 shadow-soft">
            <div className="grid gap-8 sm:grid-cols-2 lg:grid-cols-4">
              {PLATFORM_POINTS.map((p) => (
                <div key={p.title} className="flex items-start gap-4">
                  <span className={`grid h-12 w-12 shrink-0 place-items-center rounded-2xl ${t.benefitTile}`}>
                    <p.icon className="h-6 w-6" />
                  </span>
                  <div>
                    <p className="font-bold text-slate-900">{p.title}</p>
                    <p className="mt-0.5 text-sm text-slate-500">{p.body}</p>
                  </div>
                </div>
              ))}
            </div>
          </div>
        </Container>
      </section>

      {/* ---- FAQ (visible; the same array feeds the FAQPage schema) ---- */}
      {SHOW_PRICES && slug === "ai-tutor" && <AiExplainer accentClass={t.accentText} className="border-t border-slate-100 bg-white py-16" />}

      <FaqSection faqs={faqs} accentClass={t.accentText} />

      {/* ---- Related features ---- */}
      {related.length > 0 && (
        <section className="border-t border-slate-100 bg-slate-50 py-20">
          <Container>
            <div className="flex items-end justify-between gap-4">
              <div>
                <p className={`text-sm font-bold uppercase tracking-[0.14em] ${t.eyebrow}`}>Keep exploring</p>
                <h2 className="mt-3 text-2xl font-bold tracking-tight text-slate-900">
                  More from {m.category}
                </h2>
              </div>
              <Link
                href="/features"
                className={`hidden shrink-0 items-center gap-1.5 text-sm font-semibold ${t.accentText} hover:opacity-80 sm:inline-flex`}
              >
                All modules <ArrowRight className="h-4 w-4" />
              </Link>
            </div>
            <div className="mt-8 grid gap-5 sm:grid-cols-2 lg:grid-cols-4">
              {related.map((r) => {
                const RIcon = r.icon;
                return (
                  <Link
                    key={r.title}
                    href={featureHref(r.title)}
                    className={`group flex h-full flex-col rounded-2xl border border-slate-100 bg-white p-5 shadow-soft transition hover:-translate-y-1 ${t.relatedBorder} hover:shadow-lg`}
                  >
                    <div className="flex items-center gap-2.5">
                      <span className={`grid h-9 w-9 shrink-0 place-items-center rounded-lg ${t.benefitTile}`}>
                        <RIcon className="h-5 w-5" />
                      </span>
                      <h3 className="font-bold text-slate-900">{r.title}</h3>
                    </div>
                    <p className="mt-2 line-clamp-2 text-sm text-slate-600">{r.body}</p>
                    <span className={`mt-auto inline-flex items-center gap-1 pt-4 text-sm font-semibold ${t.accentText} opacity-0 transition group-hover:opacity-100`}>
                      Learn more <ArrowRight className="h-3.5 w-3.5" />
                    </span>
                  </Link>
                );
              })}
            </div>
          </Container>
        </section>
      )}

      {/* ---- CTA band ---- */}
      <section className="py-20">
        <Container>
          <div className={`relative overflow-hidden rounded-3xl bg-gradient-to-br ${t.cta} px-8 py-14 text-center shadow-xl`}>
            <div className="pointer-events-none absolute inset-0 text-white opacity-[0.08]" style={DOT_PATTERN} />
            <div className="pointer-events-none absolute -right-16 -top-16 h-64 w-64 rounded-full bg-white/10 blur-2xl" />
            <div className="pointer-events-none absolute -bottom-16 -left-16 h-64 w-64 rounded-full bg-white/10 blur-2xl" />
            <h2 className="relative text-3xl font-bold tracking-tight text-white sm:text-4xl">
              Ready to see {m.title} in action?
            </h2>
            <p className="relative mx-auto mt-4 max-w-xl text-white/85">
              Book a walkthrough and we&rsquo;ll show you {m.title} running on real school
              data — connected to the rest of the platform.
            </p>
            <div className="relative mt-8 flex flex-wrap justify-center gap-3">
              <Link
                href="/book-demo"
                className="inline-flex items-center gap-2 rounded-xl bg-white px-6 py-3 text-sm font-semibold text-slate-900 shadow-sm transition hover:bg-white/90"
              >
                Book a demo <ArrowRight className="h-4 w-4" />
              </Link>
              <Link
                href="/features"
                className="inline-flex items-center gap-2 rounded-xl border border-white/40 px-6 py-3 text-sm font-semibold text-white transition hover:bg-white/10"
              >
                <ArrowLeft className="h-4 w-4" /> Back to all modules
              </Link>
            </div>
          </div>
        </Container>
      </section>
    </div>
  );
}
