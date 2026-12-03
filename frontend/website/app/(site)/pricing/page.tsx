import { redirect } from "next/navigation";
import type { Metadata } from "next";
import Link from "next/link";
import { ArrowRight, Check } from "lucide-react";
import { Container } from "@/components/ui/primitives";
import { FaqSection } from "@/components/FaqSection";
import type { Faq } from "@/seo/faqs";
import { FaqJsonLd, JsonLd, SITE_URL } from "@/seo/structured-data";
import { modules } from "@/lib/site";
import {
  annualExGst,
  annualIncGst,
  completeCampus,
  essential,
  fairUse,
  formatINR,
  includedInEveryPlan,
  MIN_STUDENTS,
  pricingCopy,
  SHOW_PRICES,
  smartSchool,
  SUB_MINIMUM_RULE,
  TUTOR_MIN_ENROLLED,
  TUTOR_SCHOOLWIDE_MIN,
  tutorBands,
  TUTOR_FROM,
} from "@/lib/pricing";
import { PricingCards } from "@/components/PricingCards";

/**
 * /pricing — the 2026–27 rate card (see lib/pricing.ts, which follows the PDF).
 *
 * The four cards and their terms (components/PricingCards, also on the
 * homepage), the Tutor's class bands, what "AI included" means, what every
 * plan includes, and the FAQ. Every number is read from lib/pricing.ts, so no
 * two places can disagree, and every price carries "plus GST" beside it.
 */

const erp = essential;
const erpAi = smartSchool;

export const metadata: Metadata = !SHOW_PRICES ? { robots: { index: false } } : {
  title: `School Pricing — from ${formatINR(erp.rate)} per Student per Month`,
  description: `Essential is ${formatINR(erp.rate)} per student per month, Smart School ${formatINR(erpAi.rate)} and Complete Campus ${formatINR(completeCampus.rate)}, billed annually plus 18% GST. Skolar AI Tutor is a parent add-on from ${formatINR(TUTOR_FROM)} a month. Enterprise pricing for school groups and chains on request.`,
  alternates: { canonical: "/pricing" },
};

const INCLUDED = [
  "Onboarding: your students, staff, fee heads and classes imported from Excel or your old ERP",
  "Staff training in Hindi or English, live",
  "Parent app invites by SMS and WhatsApp",
  "WhatsApp and phone support, 9am–8pm",
  "Every update — no version upgrades to buy",
];

// Visible on the page AND in the FAQPage schema below — the same array.
const FAQS: Faq[] = [
  {
    q: "How is Skolar Bot priced?",
    a: `Per student per month, billed annually. Skolar AI ERP is ${formatINR(erp.rate)} per student per month and ERP + Master is ${formatINR(erpAi.rate)} per student per month, both plus 18% GST, for a minimum of ${MIN_STUDENTS} students. Your annual invoice is the rate multiplied by your enrolled students and twelve months. School groups and chains get an Enterprise quote.`,
  },
  {
    q: "Are the prices inclusive of GST?",
    a: `No. All prices on this page are exclusive of GST, currently 18%. A 500-student school on Essential pays ${formatINR(annualExGst(erp.rate, 500))} a year plus GST, which is ${formatINR(annualIncGst(erp.rate, 500))} inclusive. Your written quote shows both figures.`,
  },
  {
    q: "Is there a setup or implementation fee?",
    a: "There is no setup fee for schools going live this academic year. Data migration, portal configuration and staff training are part of onboarding, not a separate line item.",
  },
  {
    q: "Can we start on Essential and move to Smart School later?",
    a: `Yes. Every school runs on one shared student and staff record, so moving from Essential to Smart School switches the AI capabilities on for the same accounts — no re-onboarding, no second login. The rate changes from ${formatINR(erp.rate)} to ${formatINR(erpAi.rate)} per student per month from the next billing cycle, and a school that upgrades inside its first year has the months it has already paid credited towards the upgrade.`,
  },
  {
    q: "Is the website builder included?",
    a: "Yes, in every plan. The website builder, hosting and the school’s public site are part of the platform, not an agency quote on the side.",
  },
  {
    q: "How is AI usage billed?",
    a: "AI is included in the plan, up to a published fair-use limit — unlimited auto-checked homework, 30 AI written-answer checks per student per month, and four exam cycles a year on Smart School and Complete Campus. Past that a teacher can check manually, or the school buys a top-up at actual AI cost. There is no open-ended bill.",
  },
  {
    q: "Who pays for Skolar AI Tutor?",
    a: `Parents, through the school fee — it does not sit on the school's own budget. It is priced by class band: ${tutorBands
      .map((b) => `${b.name} ${formatINR(b.monthly)}`)
      .join(", ")} per student per month plus GST. The offer rates need at least ${TUTOR_MIN_ENROLLED} students enrolled from the school; a school that enrols every student in a band, with at least ${TUTOR_SCHOOLWIDE_MIN} students, gets the lower school-wide rate.`,
  },
  {
    q: "Is there a minimum school size, and where is Skolar Bot available?",
    a: `Offer pricing is for schools with at least ${MIN_STUDENTS} students, and it is valid in India only. ${SUB_MINIMUM_RULE} Groups of three or more branches get an Enterprise quote.`,
  },
];

export default function PricingPage() {
  if (!SHOW_PRICES) redirect("/book-demo");
  return (
    <div className="bg-white">
      <JsonLd
        data={{
          "@context": "https://schema.org",
          "@type": "BreadcrumbList",
          itemListElement: [
            { "@type": "ListItem", position: 1, name: "Home", item: `${SITE_URL}/` },
            { "@type": "ListItem", position: 2, name: "Pricing" },
          ],
        }}
      />
      <FaqJsonLd faqs={FAQS} path="/pricing" />

      <section className="pt-24 pb-16">
        <Container>
          <nav aria-label="Breadcrumb" className="flex items-center gap-2 text-sm text-slate-500">
            <Link href="/" className="transition-colors hover:text-slate-800">Home</Link>
            <span>/</span>
            <span className="font-medium text-slate-700">Pricing</span>
          </nav>
          <h1 className="mt-6 text-4xl font-bold tracking-tight text-slate-900 sm:text-5xl">
            {pricingCopy.h1}
          </h1>
          <p className="mt-4 max-w-3xl text-lg leading-relaxed text-slate-500">{pricingCopy.sub}</p>

          <PricingCards className="mt-12" />

          <p className="mt-8 rounded-2xl bg-brand-50 px-6 py-4 text-sm leading-relaxed text-ink-800">
            <strong className="font-semibold">Offer prices need a minimum of {MIN_STUDENTS} students.</strong>{" "}
            {SUB_MINIMUM_RULE} <strong className="font-semibold">Enterprise</strong> (3+ branches): custom quote.
          </p>
        </Container>
      </section>

      {/* Parent add-ons — the Tutor's class bands. Four prices per band, so a
          table rather than a card: a single number would be wrong for three
          of the four. */}
      <section className="border-t border-slate-100 py-16">
        <Container>
          <h2 className="text-2xl font-bold text-slate-900 sm:text-3xl">{pricingCopy.tutorHeading}</h2>
          <p className="mt-2 text-slate-600">{pricingCopy.tutorIntro}</p>

          <div className="mt-8 overflow-x-auto">
            <table className="w-full min-w-[640px] border-separate border-spacing-0 text-left text-sm">
              <thead>
                <tr className="bg-ink-900 text-white">
                  <th scope="col" className="rounded-l-xl px-5 py-3.5 font-semibold">Skolar AI Tutor</th>
                  <th scope="col" className="px-5 py-3.5 text-right font-semibold">Regular</th>
                  <th scope="col" className="px-5 py-3.5 text-right font-semibold">Monthly offer</th>
                  <th scope="col" className="px-5 py-3.5 text-right font-semibold">Yearly plan</th>
                  <th scope="col" className="rounded-r-xl px-5 py-3.5 text-right font-semibold">School-wide rate</th>
                </tr>
              </thead>
              <tbody>
                {tutorBands.map((b) => (
                  <tr key={b.id} className="border-b border-slate-100">
                    <th scope="row" className="px-5 py-4 font-semibold text-slate-900">
                      {b.name}
                      <span className="block text-xs font-normal text-slate-500">{b.classes}</span>
                    </th>
                    <td className="px-5 py-4 text-right text-slate-400 line-through">{formatINR(b.regular)}</td>
                    <td className="px-5 py-4 text-right text-lg font-bold text-slate-900">{formatINR(b.monthly)}</td>
                    <td className="px-5 py-4 text-right text-slate-600">
                      {formatINR(b.yearly)} <span className="text-xs text-slate-400">/ year</span>
                    </td>
                    <td className="px-5 py-4 text-right text-slate-600">{formatINR(b.schoolWide)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          <p className="mt-5 max-w-3xl text-sm leading-relaxed text-slate-500">
            Monthly and yearly offer prices need at least {TUTOR_MIN_ENROLLED} students enrolled from the school;
            below that the regular price applies. The school-wide rate applies when the school enrols every student
            in that band, with at least {TUTOR_SCHOOLWIDE_MIN} students. All prices per student per month, plus 18% GST.
          </p>
        </Container>
      </section>

      {/* What "AI included" means. The old page said AI was billed at actual
          cost, which read as an open-ended invoice and contradicted the rate
          card. These are the published limits. */}
      <section className="border-t border-slate-100 py-16">
        <Container>
          <h2 className="text-2xl font-bold text-slate-900 sm:text-3xl">AI fair use — built into the price</h2>
          <div className="mt-8 overflow-x-auto">
            <table className="w-full min-w-[640px] border-separate border-spacing-0 text-left text-sm">
              <thead>
                <tr className="bg-slate-100 text-slate-700">
                  <th scope="col" className="rounded-l-xl px-5 py-3.5 font-semibold">Product</th>
                  <th scope="col" className="px-5 py-3.5 font-semibold">Included</th>
                  <th scope="col" className="rounded-r-xl px-5 py-3.5 font-semibold">Beyond the limit</th>
                </tr>
              </thead>
              <tbody>
                {fairUse.map((f) => (
                  <tr key={f.product} className="border-b border-slate-100 align-top">
                    <th scope="row" className="px-5 py-4 font-semibold text-slate-900">{f.product}</th>
                    <td className="px-5 py-4 text-slate-600">{f.included}</td>
                    <td className="px-5 py-4 text-slate-600">{f.beyond}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Container>
      </section>

      <section className="border-t border-slate-100 py-16">
        <Container>
          <div className="grid gap-8 rounded-3xl bg-slate-50 p-8 lg:grid-cols-[1fr_1.2fr]">
            <div>
              <h2 className="text-2xl font-bold text-slate-900">Included in every plan</h2>
              <p className="mt-2 text-slate-600">
                {modules.length}+ modules share one student, staff and fee record — you are choosing which plan to run,
                not buying modules one by one.
              </p>
            </div>
            <ul className="grid gap-2.5 sm:grid-cols-2">
              {[...includedInEveryPlan, ...INCLUDED].map((i) => (
                <li key={i} className="flex gap-2 text-sm text-slate-700">
                  <Check className="mt-0.5 h-4 w-4 shrink-0 text-brand-600" />
                  {i}
                </li>
              ))}
            </ul>
          </div>
        </Container>
      </section>

      <FaqSection faqs={FAQS} heading="Pricing questions" />

      <section className="pb-20">
        <Container>
          <div className="rounded-3xl bg-ink-900 px-8 py-12 text-center text-white">
            <h2 className="text-2xl font-bold sm:text-3xl">Get your written quote in 24 hours</h2>
            <p className="mt-3 text-white/75">Student count, board and the plan you want — that is all we need. Quotes show ex-GST and inc-GST totals.</p>
            <Link href="/book-demo" className="mt-6 inline-flex items-center gap-2 rounded-full bg-gradient-to-r from-accent-400 to-accent-500 px-6 py-3 font-semibold text-white">
              Request a quote <ArrowRight className="h-4 w-4" />
            </Link>
          </div>
        </Container>
      </section>
    </div>
  );
}
