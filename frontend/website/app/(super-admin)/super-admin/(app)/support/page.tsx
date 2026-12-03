"use client";

import Link from "@super-admin/link";
import { LifeBuoy, Mail, MessageSquare, Megaphone } from "lucide-react";
import { Card, PageHeader } from "@super-admin/components/ui";

/**
 * Support desk — not built.
 *
 * This page used to show a queue of invented tickets with SLA timers and
 * satisfaction scores. There is no ticket store behind it: no table, no
 * endpoint, nothing that a "reply" or "resolve" button could have written to.
 * Rather than keep a convincing fiction, it now says so and points at the
 * channels that do work.
 */
export default function SupportPage() {
  return (
    <>
      <PageHeader title="Support Desk" subtitle="Ticketing is not part of the platform yet." />

      <Card>
        <div className="flex items-start gap-4">
          <span className="grid h-12 w-12 shrink-0 place-items-center rounded-2xl bg-amber-50 text-amber-600">
            <LifeBuoy className="h-6 w-6" />
          </span>
          <div>
            <h2 className="font-bold text-ink-900">There is no ticket store</h2>
            <p className="mt-1 max-w-2xl text-sm text-slate-600">
              A support queue needs somewhere to keep tickets, replies and their state. The platform has none —
              no table and no endpoint — so this page has nothing true to show. It previously displayed a sample
              queue, which read as real and was not.
            </p>
            <p className="mt-3 max-w-2xl text-sm text-slate-600">
              Building it means a ticket table (requester, school, subject, status, thread), endpoints to raise,
              reply and resolve, and a view for whoever answers.
            </p>
          </div>
        </div>
      </Card>

      <div className="mt-6 grid gap-4 sm:grid-cols-3">
        {[
          { title: "Announcements", desc: "Reach every school, or one role, from Communication.", href: "/communication", icon: <Megaphone className="h-6 w-6" />, tile: "bg-brand-50 text-brand-600" },
          { title: "Direct messages", desc: "Staff, students and parents already message one another in their portals.", href: "/communication", icon: <MessageSquare className="h-6 w-6" />, tile: "bg-emerald-50 text-emerald-600" },
          { title: "School admins", desc: "Each school's principal is reachable from Schools / Tenants.", href: "/schools", icon: <Mail className="h-6 w-6" />, tile: "bg-slate-100 text-slate-600" },
        ].map((c) => (
          <Link key={c.title} href={c.href} className="rounded-2xl border border-slate-100 bg-white p-5 transition hover:-translate-y-0.5 hover:border-brand-200 hover:shadow-soft">
            <span className={`grid h-12 w-12 place-items-center rounded-2xl ${c.tile}`}>{c.icon}</span>
            <h3 className="mt-3 font-bold text-ink-900">{c.title}</h3>
            <p className="mt-1 text-sm text-slate-500">{c.desc}</p>
          </Link>
        ))}
      </div>
    </>
  );
}
