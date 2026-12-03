"use client";

import { useState, type FormEvent } from "react";
import { motion } from "framer-motion";
import {
  ArrowRight, Building2, CheckCircle2, Clock, Loader2, Mail, Phone,
  ShieldCheck, UserRound,
} from "lucide-react";
import { Container, Reveal, SectionHeading } from "@/components/ui/primitives";
import { site } from "@/lib/site";
import { attribution, metaServerKeys, newEventId, track } from "@/lib/track";
import { WHATSAPP_CONSENT } from "@/lib/consent";

type Status = "idle" | "submitting" | "success" | "error";

// The three details the design lists down the left panel, each in a tinted disc.
const details = [
  { icon: Phone, label: "Contact", value: site.phone, href: `tel:${site.phone.replace(/\s/g, "")}`, tone: "bg-brand-50 text-brand-600" },
  { icon: Mail, label: "Email", value: site.email, href: `mailto:${site.email}`, tone: "bg-accent-50 text-accent-500" },
  { icon: Building2, label: "Company", value: site.company, href: null, tone: "bg-emerald-50 text-emerald-600" },
];

// The reassurance strip that closes the panel.
const assurances = [
  { icon: ShieldCheck, text: "Secure" },
  { icon: CheckCircle2, text: "No obligation" },
  { icon: UserRound, text: "Personalized walkthrough" },
];

export function Contact() {
  const [status, setStatus] = useState<Status>("idle");
  const [error, setError] = useState<string>("");

  async function onSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setStatus("submitting");
    setError("");
    const form = e.currentTarget;
    const data = Object.fromEntries(new FormData(form).entries());
    // One id per submission, so this submission's Lead reaches Meta once.
    const eventId = newEventId();

    try {
      const res = await fetch("/api/leads", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          ...data,
          source_path: window.location.pathname,
          ...attribution(),
          event_id: eventId,
          ...metaServerKeys(),
        }),
      });
      if (!res.ok) {
        const body = await res.json().catch(() => null);
        // Two different shapes reach this form. The Next route answers
        // {error: "text"}, but /api/* is proxied to the backend, which answers
        // its envelope {error: {code, message, request_id}} — and passing that
        // object to Error() rendered a literal "[object Object]" at the visitor.
        // Read the message out of either shape, and never show a raw object.
        const raw = body?.error;
        const msg =
          typeof raw === "string"
            ? raw
            : typeof raw?.message === "string"
              ? raw.message
              : typeof body?.message === "string"
                ? body.message
                : "Something went wrong. Please try again.";
        track("demo_request_failed", { reason: msg, status_code: res.status });
        throw new Error(msg);
      }
      // Fired only after the server confirms the lead was accepted (201), not
      // on click — a submit that 502s the way every lead did before the mail
      // env fix would otherwise be counted as a conversion.
      track("demo_request_submitted", {
        event_id: eventId,
        school: String(data.school ?? ""),
        has_phone: Boolean(String(data.phone ?? "").trim()),
        has_message: Boolean(String(data.message ?? "").trim()),
      });
      setStatus("success");
      form.reset();
    } catch (err) {
      setStatus("error");
      setError(err instanceof Error ? err.message : "Unexpected error");
      // A network failure never reached the branch above, so report it here.
      if (!(err instanceof Error) || !err.message) {
        track("demo_request_failed", { reason: "network_error" });
      }
    }
  }

  return (
    <section id="contact" className="py-24">
      <Container>
        <SectionHeading
          eyebrow="Book a Demo"
          title={
            <>
              See Skolar Bot
              <br />
              <span className="text-gradient">in action.</span>
            </>
          }
          subtitle="Tell us about your school and we'll set up a personalized walkthrough."
        />

        <Reveal delay={0.08}>
          <div className="mt-14 grid overflow-hidden rounded-3xl border border-slate-100 bg-white shadow-glass lg:grid-cols-[0.85fr_1fr]">
            {/* Left: the tinted panel with the contact details. The artboard sets
                a photo of a principal at a dashboard above these rows; that asset
                isn't in /public yet, so the panel runs without it for now. */}
            <div className="flex flex-col justify-between bg-brand-50/50 p-8 lg:p-10">
              <div className="space-y-5">
                {details.map((d) => {
                  const Row = (
                    <>
                      <span className={`grid h-11 w-11 shrink-0 place-items-center rounded-full ${d.tone}`}>
                        <d.icon className="h-5 w-5" />
                      </span>
                      <span className="min-w-0 leading-tight">
                        <span className="block text-xs text-slate-500">{d.label}</span>
                        <span className="block truncate font-bold text-ink-900">{d.value}</span>
                      </span>
                    </>
                  );
                  return d.href ? (
                    <a key={d.label} href={d.href} className="flex items-center gap-4 transition-opacity hover:opacity-80">
                      {Row}
                    </a>
                  ) : (
                    <div key={d.label} className="flex items-center gap-4">{Row}</div>
                  );
                })}
              </div>

              <div className="mt-10 flex flex-wrap items-center gap-x-4 gap-y-2 border-t border-brand-100 pt-5 text-xs text-slate-600 sm:gap-x-5">
                {assurances.map((a) => (
                  <span key={a.text} className="inline-flex items-center gap-1.5">
                    <a.icon className="h-4 w-4 shrink-0 text-brand-600" />
                    {a.text}
                  </span>
                ))}
              </div>
            </div>

            {/* Right: form */}
            <div className="p-8 lg:p-10">
              {status === "success" ? (
                <motion.div
                  initial={{ opacity: 0, scale: 0.96 }}
                  animate={{ opacity: 1, scale: 1 }}
                  className="flex h-full flex-col items-center justify-center text-center"
                >
                  <CheckCircle2 className="h-14 w-14 text-brand-600" />
                  <h3 className="mt-4 text-2xl font-bold text-ink-900">Thank you!</h3>
                  <p className="mt-2 max-w-sm text-slate-600">
                    We&apos;ve received your request. Our team will reach out within 24 hours.
                  </p>
                  <button
                    onClick={() => setStatus("idle")}
                    className="mt-6 text-sm font-semibold text-brand-600"
                  >
                    Submit another response
                  </button>
                </motion.div>
              ) : (
                <form onSubmit={onSubmit} className="space-y-5">
                  <div className="grid gap-5 sm:grid-cols-2">
                    <Field label="Full Name" name="name" placeholder="Aditi Sharma" required />
                    <Field label="Work Email" name="email" type="email" placeholder="you@school.edu" required />
                  </div>
                  <div className="grid gap-5 sm:grid-cols-2">
                    <Field label="School Name" name="school" placeholder="Delhi Public School" required />
                    <Field label="Phone" name="phone" placeholder="+91 98765 43210" />
                  </div>
                  <div>
                    <label className="mb-1.5 block text-sm font-medium text-slate-700">Message</label>
                    <textarea
                      name="message"
                      rows={4}
                      placeholder="Tell us about your school…"
                      className="w-full rounded-xl border border-slate-200 px-4 py-3 text-sm outline-none transition focus:border-brand-500 focus:ring-2 focus:ring-brand-100"
                    />
                  </div>
                  <label className="flex cursor-pointer items-start gap-3 rounded-xl border border-slate-200 bg-slate-50 px-4 py-3 text-sm text-slate-700">
                    <input
                      type="checkbox"
                      name="whatsapp_consent"
                      className="mt-0.5 h-4 w-4 shrink-0 accent-brand-600"
                    />
                    <span>
                      {WHATSAPP_CONSENT.text}{" "}
                      <span className="text-slate-500">(Optional — we will contact you about your demo either way.)</span>
                    </span>
                  </label>
                  {status === "error" && <p className="text-sm text-red-600">{error}</p>}
                  {/* The design makes this the page's closing orange CTA. */}
                  <button
                    type="submit"
                    disabled={status === "submitting"}
                    className="btn-accent inline-flex h-14 w-full items-center justify-center gap-2 rounded-xl text-base shadow-[0_14px_30px_-12px_rgba(248,80,0,0.65)] transition-all hover:brightness-95 disabled:opacity-60"
                  >
                    {status === "submitting" ? (
                      <>
                        <Loader2 className="h-4 w-4 animate-spin" /> Submitting…
                      </>
                    ) : (
                      <>
                        Request Demo <ArrowRight className="h-4 w-4" />
                      </>
                    )}
                  </button>
                  <p className="flex items-center justify-center gap-1.5 text-xs text-slate-500">
                    <Clock className="h-3.5 w-3.5" /> Typically responds within 24 hours
                  </p>
                  <p className="text-center text-xs text-slate-500">
                    We use your details to arrange your demo.
                  </p>
                  {/* For the visitor who is not ready to talk yet: the live
                      demo needs no form at all. */}
                  <p className="border-t border-slate-100 pt-4 text-center text-sm text-slate-600">
                    Want to explore first?{" "}
                    <a href="/demo" className="font-semibold text-brand-600 hover:text-brand-700">
                      Try the live demo →
                    </a>
                  </p>
                </form>
              )}
            </div>
          </div>
        </Reveal>
      </Container>
    </section>
  );
}

function Field({
  label,
  name,
  type = "text",
  placeholder,
  required,
}: {
  label: string;
  name: string;
  type?: string;
  placeholder?: string;
  required?: boolean;
}) {
  return (
    <div>
      <label className="mb-1.5 block text-sm font-medium text-slate-700">
        {label}
        {required && <span className="text-accent-500"> *</span>}
      </label>
      <input
        name={name}
        type={type}
        required={required}
        placeholder={placeholder}
        className="w-full rounded-xl border border-slate-200 px-4 py-3 text-sm outline-none transition focus:border-brand-500 focus:ring-2 focus:ring-brand-100"
      />
    </div>
  );
}
