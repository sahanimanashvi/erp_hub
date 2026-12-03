import type { Metadata } from "next";
import Link from "next/link";
import { ArrowRight, Mail, MapPin, MessageCircle, Phone } from "lucide-react";
import { site, social } from "@/lib/site";

/**
 * /contact — the page "Contact Us" in the nav has always promised.
 *
 * It pointed at /#contact, which is the homepage's Book a Demo form. A demo
 * request is one reason to get in touch and not the only one: a school already
 * paying, a parent with a login problem and a journalist all arrive here too,
 * and a form headed "Book a Demo" turns each of them away.
 *
 * Only the channels that actually exist: the phone and address the footer
 * already prints, the e-mail in lib/site, and the social accounts the footer
 * links. No office address is invented, and there is no form here — the demo
 * form at /book-demo is the one that works, so this page sends you to it.
 */
export const metadata: Metadata = {
  title: `Contact ${site.name} — talk to us`,
  description: `Call ${site.phone}, write to ${site.email}, or book a walkthrough of ${site.name} for your school.`,
  alternates: { canonical: "/contact" },
};

const CHANNELS = [
  {
    Icon: Phone,
    label: "Call us",
    value: site.phone,
    href: `tel:${site.phone.replace(/\s/g, "")}`,
    note: "The fastest way to reach a person.",
  },
  {
    Icon: Mail,
    label: "Email us",
    value: site.email,
    href: `mailto:${site.email}`,
    note: "For anything that needs a written answer.",
  },
  {
    Icon: MessageCircle,
    label: "WhatsApp",
    value: site.phone,
    href: `https://wa.me/${site.phone.replace(/\D/g, "")}`,
    note: "Same number, if you would rather type.",
  },
];

export default function ContactPage() {
  return (
    // Chrome (components/layout/Chrome.tsx) already wraps every route in
    // the Header, a <main> and the Footer, so rendering them again here
    // drew the footer twice, stacked a second fixed header on the first
    // and nested a <main> inside a <main>.
    //
    // pt: the Header is FIXED, so it takes no space in the flow. The two
    // numbers are HEADER_H in components/layout/Header.tsx.
    <div className="bg-white pt-[60px] font-[family-name:var(--font-poppins)] text-black lg:pt-[72px]">
      <section className="px-4 pb-14 pt-12 sm:px-8 lg:px-12">
        <div className="mx-auto max-w-site-inner">
          <span className="inline-flex rounded-full bg-site-blue-tint px-4 py-2 text-[12px] font-bold uppercase tracking-[.12em] text-site-blue">
            Contact
          </span>
          <h1 className="mt-6 max-w-[900px] text-[clamp(34px,4.6vw,60px)] font-bold leading-[1.08] tracking-[-.03em]">
            Talk to us.
          </h1>
          <p className="mt-6 max-w-[700px] text-[18px] leading-[1.55] text-slate-600">
            Whether you are choosing a platform, already running one of ours, or a parent who
            cannot sign in — these all reach us.
          </p>

          <div className="mt-10 grid gap-4 md:grid-cols-3">
            {CHANNELS.map((c) => (
              <a
                key={c.label}
                href={c.href}
                className="group rounded-[18px] border border-slate-200 p-6 transition-colors hover:border-site-blue"
              >
                <span className="grid h-11 w-11 place-items-center rounded-[13px] bg-site-blue-tint text-site-blue">
                  <c.Icon className="h-5 w-5" strokeWidth={2.2} />
                </span>
                <h2 className="mt-4 text-[13px] font-bold uppercase tracking-[.1em] text-slate-500">{c.label}</h2>
                <p className="mt-1.5 text-[18px] font-semibold group-hover:text-site-blue">{c.value}</p>
                <p className="mt-2 text-[13.5px] leading-[1.5] text-slate-600">{c.note}</p>
              </a>
            ))}
          </div>
        </div>
      </section>

      <section className="px-4 py-14 sm:px-8 lg:px-12" style={{ background: "#FAFBFE" }}>
        <div className="mx-auto max-w-site-inner grid gap-10 lg:grid-cols-2">
          <div>
            <h2 className="text-[clamp(24px,2.8vw,34px)] font-bold tracking-[-.02em]">
              Want to see it on your own school's data?
            </h2>
            <p className="mt-4 max-w-[520px] text-[15.5px] leading-[1.6] text-slate-600">
              A walkthrough is the quickest way to judge it. Pick a time and we will run through
              the parts that matter to you — or open the live demo now and look around yourself.
            </p>
            <div className="mt-7 flex flex-wrap gap-4">
              <Link
                href="/book-demo"
                className="sb-press inline-flex items-center gap-2 rounded-full bg-[#FF5A00] px-8 py-3.5 text-[17px] font-medium text-white transition-transform hover:-translate-y-[2px]"
              >
                Book a demo <ArrowRight className="h-5 w-5" />
              </Link>
              <Link
                href="/demo"
                className="sb-press inline-flex items-center rounded-full border border-slate-200 bg-white px-8 py-3.5 text-[17px] transition-colors hover:border-slate-400"
              >
                Live demo
              </Link>
            </div>
          </div>

          <div className="rounded-[20px] border border-slate-200 bg-white p-7">
            <h3 className="flex items-center gap-2.5 text-[17px] font-semibold">
              <MapPin className="h-5 w-5 text-site-blue" strokeWidth={2.2} />
              {site.company}
            </h3>
            <p className="mt-3 text-[14.5px] leading-[1.6] text-slate-600">
              {site.name} is built by {site.company}. For partnerships, press or anything that is
              not a support question, the e-mail above reaches the same team.
            </p>
            <div className="mt-6 border-t border-slate-100 pt-5">
              <p className="text-[12px] font-bold uppercase tracking-[.1em] text-slate-500">Follow</p>
              <ul className="mt-3 flex flex-wrap gap-3">
                {social.map((s) => (
                  <li key={s.label}>
                    <a
                      href={s.href}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex rounded-full border border-slate-200 px-4 py-2 text-[13.5px] transition-colors hover:border-site-blue hover:text-site-blue"
                    >
                      {s.label}
                    </a>
                  </li>
                ))}
              </ul>
            </div>
          </div>
        </div>
      </section>
    </div>
  );
}
