/**
 * The ₹25-plan AI vs ₹199 AI Tutor explainer. Content lives in
 * lib/pricing.ts (`pricingCopy.aiExplainer`); this only lays it out, so the
 * pricing page and the AI Tutor feature page can never drift apart.
 */

import { pricingCopy } from "@/lib/pricing";

export function AiExplainer({ accentClass = "text-violet-700", className = "" }: { accentClass?: string; className?: string }) {
  const x = pricingCopy.aiExplainer;
  return (
    <section aria-labelledby="ai-explainer-heading" className={className}>
      <div className="mx-auto w-full max-w-5xl px-6">
        <h2 id="ai-explainer-heading" className="text-2xl font-bold tracking-tight text-slate-900 md:text-3xl">
          {x.heading}
        </h2>
        <p className="mt-2 max-w-2xl text-slate-600">{x.intro}</p>
        <div className="mt-8 grid gap-5 md:grid-cols-2">
          {x.columns.map((c) => (
            <div key={c.name} className="flex flex-col rounded-2xl border border-slate-200 bg-white p-6 shadow-soft">
              <p className={`text-xs font-bold uppercase tracking-[0.14em] ${accentClass}`}>{c.who}</p>
              <h3 className="mt-2 text-lg font-bold text-slate-900">{c.name}</h3>
              <p className="mt-1 text-sm font-semibold text-slate-700">{c.price}</p>
              <ul className="mt-4 space-y-2">
                {c.points.map((pt) => (
                  <li key={pt} className="flex gap-2 text-sm text-slate-700">
                    <span aria-hidden="true" className={`mt-[3px] font-bold ${accentClass}`}>✓</span>
                    {pt}
                  </li>
                ))}
              </ul>
              <p className="mt-5 text-sm leading-relaxed text-slate-600">{c.line}</p>
            </div>
          ))}
        </div>
        <p className="mt-4 text-xs text-slate-500">{pricingCopy.gstLine}</p>
      </div>
    </section>
  );
}

export default AiExplainer;
