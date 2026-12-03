"use client";

/**
 * Social proof — logo strip plus three quotes.
 *
 * EVERY quote, name, school and logo here is a PLACEHOLDER, and they are marked
 * as such in the markup rather than dressed up as real. Inventing a principal
 * and a school to fill a testimonial card is fabricating a customer reference;
 * it would also be the single most damaging thing on the page to be caught
 * doing. The layout is final and ready — swapping in real quotes is a data edit
 * in PLACEHOLDER_QUOTES below.
 *
 * The section stays hidden until there is at least one real quote (see
 * `hasRealQuotes`), so the page never ships visible lorem to a live visitor.
 */
type Quote = { quote: string; person: string; where: string; placeholder?: boolean };

const PLACEHOLDER_QUOTES: Quote[] = [
  {
    quote:
      "Fee follow-ups that took my office a week now take one AI reminder. Parents actually reply.",
    person: "Principal name",
    where: "School name · City",
    placeholder: true,
  },
  {
    quote:
      "The AI timetable saved our coordinator three days at the start of term, with zero clashes.",
    person: "Academic coordinator",
    where: "School name · City",
    placeholder: true,
  },
  {
    quote:
      "I ask the parent assistant about my daughter's homework instead of calling the school. It just answers.",
    person: "Parent name",
    where: "Grade · School name",
    placeholder: true,
  },
];

const hasRealQuotes = PLACEHOLDER_QUOTES.some((q) => !q.placeholder);

export function Testimonials() {
  // Nothing real to show yet — render nothing rather than placeholder quotes
  // attributed to schools that do not exist.
  if (!hasRealQuotes) return null;

  return (
    <section className="bg-white px-6 py-[100px] lg:px-10 xl:px-14">
      <div className="mx-auto max-w-site">
        <div data-reveal className="text-center">
          <span className="text-[14px] font-extrabold uppercase tracking-[.18em] text-site-blue">
            Trusted by schools
          </span>
          <h2 className="mt-5 text-[clamp(30px,3.4vw,54px)] font-extrabold leading-[1.15] tracking-[-.035em] text-site-navy">
            What principals say
            <br />
            after the first term.
          </h2>
        </div>

        <div className="mt-10 flex flex-wrap items-center justify-center gap-x-10 gap-y-6 opacity-80">
          {Array.from({ length: 6 }).map((_, i) => (
            <span
              key={i}
              className="rounded-lg bg-site-tint px-6 py-3 text-[13px] font-extrabold tracking-[.14em] text-site-navy/50"
            >
              SCHOOL LOGO
            </span>
          ))}
        </div>

        <div className="mt-12 grid gap-5 md:grid-cols-3">
          {PLACEHOLDER_QUOTES.filter((q) => !q.placeholder).map((q, i) => (
            <figure
              key={q.person}
              data-reveal
              data-reveal-index={i}
              className="rounded-[28px] border border-site-navy/[.07] bg-white p-7 shadow-site-card"
            >
              <span className="text-[34px] font-extrabold leading-none text-site-blue/25">“</span>
              <p className="mt-1 text-[15px] text-site-orange">★★★★★</p>
              <blockquote className="mt-3 text-[17px] leading-[1.65] text-site-navy/85">
                {q.quote}
              </blockquote>
              <figcaption className="mt-5 border-t border-site-navy/[.07] pt-4">
                <span className="block text-[16px] font-extrabold text-site-navy">{q.person}</span>
                <span className="block text-[14px] text-site-navy/80">{q.where}</span>
              </figcaption>
            </figure>
          ))}
        </div>
      </div>
    </section>
  );
}
