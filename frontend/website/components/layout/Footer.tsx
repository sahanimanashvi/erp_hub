import { ChevronRight, Heart, Zap } from "lucide-react";
import { site } from "@/lib/site";
import { featureHref } from "@/lib/features";

// Every link here goes to a page that exists. Eight of them used to be href="#"
// — Careers, Blog, Press, Documentation, Help Center, Webinars, Case Studies and
// Security — kept "until those pages are built", which is a dead link in a
// visitor's hands today and the kind of thing that costs a school's trust on the
// page where it is reading the terms. They are gone rather than pointed at
// invented routes that would 404 or at pages written to justify the link
// (WEB-019). "Resources" held nothing else, so that column went with them. Each
// comes back the day its page does — and it is the page, not the link, that is
// the work. Blog is back: /blog exists.
const columns: { title: string; links: { label: string; href: string }[] }[] = [
  {
    title: "Product",
    links: [
      { label: "School ERP", href: featureHref("ERP & SMS") },
      { label: "LMS", href: featureHref("LMS") },
      { label: "AI Tutor", href: featureHref("AI Tutor") },
      { label: "Home Tutor", href: featureHref("Home Tutor") },
      { label: "Analytics", href: featureHref("Graphical Data & Reports") },
    ],
  },
  {
    title: "Company",
    links: [
      { label: "About Us", href: "/#about" },
      { label: "Blog", href: "/blog" },
      { label: "Contact", href: "/#contact" },
    ],
  },
  {
    title: "Legal",
    links: [
      { label: "Privacy Policy", href: "/privacy" },
      { label: "Terms", href: "/terms" },
      { label: "Data Deletion", href: "/data-deletion" },
    ],
  },
];

export function Footer() {
  return (
    // The design floats the footer as a white card on the page ground rather
    // than running it full-bleed to the edges.
    <footer className="pb-10 pt-6">
      <div className="container-x">
        <div className="rounded-3xl border border-slate-100 bg-white p-8 shadow-soft sm:p-10 lg:p-12">
          <div className="grid gap-12 lg:grid-cols-[1.6fr_repeat(3,1fr)]">
            <div>
              <div className="flex items-center gap-3">
                <img src="/skolarbot-mark.png" alt="Skolar Bot" className="h-12 w-12 shrink-0 object-contain"
              loading="lazy"
              decoding="async" />
                <span className="text-2xl font-bold text-ink-900">
                  Skolar <span className="text-[#0c77f7]">Bot</span>
                </span>
              </div>
              <p className="mt-5 max-w-xs text-sm leading-relaxed text-slate-600">
                {site.description}
              </p>
              {/* Skolar Bot is one product of the parent company — make the
                  relationship explicit rather than leaving it to the fine print. */}
              <div className="mt-6 inline-flex items-center gap-2 rounded-xl border border-slate-200 bg-white px-4 py-2.5">
                <Zap className="h-4 w-4 fill-current text-accent-500" />
                <span className="text-sm text-slate-600">Powered by</span>
                <span className="text-sm font-bold text-brand-600">{site.companyShort}</span>
              </div>
            </div>

            {columns.map((col) => (
              <div key={col.title}>
                <h4 className="text-base font-bold text-ink-900">{col.title}</h4>
                <ul className="mt-5 space-y-3">
                  {col.links.map((link) => (
                    <li key={link.label}>
                      <a
                        href={link.href}
                        className="group inline-flex items-center gap-1.5 text-sm text-slate-600 transition-colors hover:text-brand-600"
                      >
                        <ChevronRight className="h-3.5 w-3.5 shrink-0 text-brand-500 transition-transform group-hover:translate-x-0.5" />
                        {link.label}
                      </a>
                    </li>
                  ))}
                </ul>
              </div>
            ))}
          </div>

          <div className="mt-12 flex flex-col items-center justify-between gap-4 border-t border-slate-200 pt-8 sm:flex-row">
            <p className="text-sm text-slate-500">
              © 2026 {site.name} by {site.company}. All rights reserved.
            </p>
            <div className="flex items-center gap-4">
              <p className="inline-flex items-center gap-2 text-sm text-slate-500">
                Made with care for schools worldwide.
                <Heart className="h-4 w-4 text-accent-500" />
              </p>
              {/* Discreet entry to the platform control plane — reachable, not advertised. */}
              <a
                href={`${process.env.NEXT_PUBLIC_SUPER_ADMIN_URL ?? "http://localhost:3005"}/login`}
                className="text-xs text-slate-400 transition hover:text-brand-600"
              >
                Admin
              </a>
            </div>
          </div>
        </div>
      </div>
    </footer>
  );
}
