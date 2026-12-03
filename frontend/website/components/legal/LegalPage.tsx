import Link from "next/link";
import type { ReactNode } from "react";
import { site } from "@/lib/site";

/**
 * The shared frame for the legal pages (privacy, terms, data deletion).
 *
 * Plain server-rendered HTML on purpose: Meta's App Review fetches these URLs
 * without JavaScript or a login, and a page that only renders client-side reads
 * to their crawler as empty.
 */

export const LEGAL_UPDATED = "13 September 2026";

export interface LegalSection {
  id: string;
  title: string;
  body: ReactNode;
}

export function LegalPage({
  title,
  intro,
  sections,
}: {
  title: string;
  intro: ReactNode;
  sections: LegalSection[];
}) {
  return (
    <section className="bg-haze px-6 pb-24 pt-32">
      <article className="mx-auto max-w-3xl">
        <p className="text-sm font-semibold uppercase tracking-wider text-brand-600">
          {site.name} · {site.company}
        </p>
        <h1 className="mt-2 text-4xl font-extrabold tracking-tight text-slate-900">{title}</h1>
        <p className="mt-2 text-sm text-slate-500">Last updated: {LEGAL_UPDATED}</p>
        <div className="legal-body mt-6 text-[15.5px] leading-7 text-slate-700">{intro}</div>

        <nav aria-label="On this page" className="mt-8 rounded-2xl border border-slate-200 bg-white p-5">
          <p className="text-sm font-semibold text-slate-900">On this page</p>
          <ol className="mt-3 grid gap-1.5 text-sm sm:grid-cols-2">
            {sections.map((s, i) => (
              <li key={s.id}>
                <a href={`#${s.id}`} className="text-brand-600 hover:underline">
                  {i + 1}. {s.title}
                </a>
              </li>
            ))}
          </ol>
        </nav>

        {sections.map((s, i) => (
          <section key={s.id} id={s.id} className="mt-10 scroll-mt-28">
            <h2 className="text-xl font-bold text-slate-900">
              {i + 1}. {s.title}
            </h2>
            <div className="legal-body mt-3 text-[15.5px] leading-7 text-slate-700">{s.body}</div>
          </section>
        ))}

        <footer className="mt-14 rounded-2xl border border-slate-200 bg-white p-5 text-sm text-slate-600">
          <p>
            <strong className="text-slate-900">{site.company}</strong> — operator of {site.name}
          </p>
          <p className="mt-1">
            Email:{" "}
            <a className="text-brand-600 hover:underline" href={`mailto:${site.email}`}>
              {site.email}
            </a>{" "}
            · WhatsApp: {site.phone}
          </p>
          <p className="mt-3 flex flex-wrap gap-4">
            <Link className="text-brand-600 hover:underline" href="/privacy">Privacy Policy</Link>
            <Link className="text-brand-600 hover:underline" href="/terms">Terms of Service</Link>
            <Link className="text-brand-600 hover:underline" href="/data-deletion">Data Deletion</Link>
          </p>
        </footer>
      </article>
    </section>
  );
}
