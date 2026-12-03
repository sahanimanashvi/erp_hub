import Link from "next/link";
import { ArrowRight } from "lucide-react";
import { SectionHeading, Accent } from "@/components/site/SectionHeading";
import { PricingCards } from "@/components/PricingCards";

/**
 * Pricing, on the homepage — the nav's seventh stop, after Solutions.
 *
 * The same four cards and terms as /pricing (components/PricingCards); that page keeps
 * what every plan includes and the pricing FAQ.
 */
export function PricingBand() {
  return (
    <section className="bg-white px-4 py-[70px] sm:px-8 lg:px-12 lg:py-14">
      <div className="mx-auto max-w-site">
        <SectionHeading
          eyebrow="Pricing"
          title={
            <>
              One Rate <Accent>Per Student</Accent>, Per Month.
            </>
          }
          subtitle="Everything your school needs, with transparent per-student pricing."
        />

        <div data-reveal>
          <PricingCards className="mt-14" />
        </div>

        <p className="mt-8 text-center">
          <Link
            href="/pricing"
            className="inline-flex items-center gap-2 text-[15px] font-medium text-site-blue hover:underline"
          >
            What every plan includes, and pricing questions
            <ArrowRight className="h-4 w-4" />
          </Link>
        </p>
      </div>
    </section>
  );
}
