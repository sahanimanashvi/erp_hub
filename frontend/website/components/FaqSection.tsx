/**
 * Visible FAQ section for feature pages.
 *
 * This is the half that actually matters. FAQPage schema without visible
 * on-page content is a structured-data violation, and the SEO value here comes
 * from the text being crawlable — not from the markup.
 *
 * Uses native <details>/<summary>: no JS, no client component, content is in the
 * HTML source even when collapsed, and keyboard/screen-reader behaviour is
 * correct for free. Do not replace this with a JS accordion that mounts content
 * on click — that hides the text from crawlers.
 *
 * Styled for the feature pages' light ground; `accentClass` takes the page's
 * category colour for the eyebrow so the section reads as part of the page.
 */

import type { Faq } from "@/seo/faqs";

export function FaqSection({
  faqs,
  heading = "Frequently asked questions",
  eyebrow = "FAQ",
  accentClass = "text-brand-600",
}: {
  faqs: Faq[];
  heading?: string;
  eyebrow?: string;
  accentClass?: string;
}) {
  if (!faqs?.length) return null;

  return (
    <section aria-labelledby="faq-heading" className="bg-white">
      <div className="mx-auto w-full max-w-3xl px-6 py-20 md:py-24">
        <p className={`mb-3 text-xs font-bold uppercase tracking-[0.18em] ${accentClass}`}>{eyebrow}</p>

        {/* h2 — the page's single h1 stays on the hero */}
        <h2 id="faq-heading" className="mb-8 text-3xl font-bold tracking-tight text-slate-900 md:text-4xl">
          {heading}
        </h2>

        <dl className="divide-y divide-slate-200 border-y border-slate-200">
          {faqs.map((faq) => (
            <div key={faq.q}>
              <details className="group py-5 [&_summary::-webkit-details-marker]:hidden">
                <summary className="flex cursor-pointer list-none items-start justify-between gap-6 text-left">
                  <dt className="text-base font-semibold leading-relaxed text-slate-900 md:text-lg">{faq.q}</dt>
                  <span
                    aria-hidden="true"
                    className="mt-1 shrink-0 text-xl leading-none text-slate-400 transition-transform duration-200 group-open:rotate-45"
                  >
                    +
                  </span>
                </summary>
                <dd className="mt-4 max-w-prose text-[15px] leading-relaxed text-slate-600">{faq.a}</dd>
              </details>
            </div>
          ))}
        </dl>
      </div>
    </section>
  );
}

export default FaqSection;
