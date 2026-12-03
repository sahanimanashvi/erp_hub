"use client";

import { useAuth } from "@principal/lib/auth";
import { Card, PageHeader } from "@principal/components/ui";

export default function ProfilePage() {
  const { user, activeSchool } = useAuth();
  // `cap` title-cases the value on screen. A role arrives as "principal" and
  // wants it; an address does not — `capitalize` on the whole list turned
  // somebody@gmail.com into Somebody@Gmail.Com, which is not their address and
  // reads as a typo in their own account page.
  const rows = [
    { label: "Full name", value: user?.full_name ?? "—" },
    { label: "Email", value: user?.email ?? "—" },
    { label: "Role", value: activeSchool?.role ?? "principal", cap: true },
    { label: "School", value: activeSchool?.school_name ?? "—" },
  ];
  return (
    <>
      <PageHeader title="Profile" subtitle="Your account details." />
      <Card className="max-w-2xl">
        <div className="flex items-center gap-4 border-b border-slate-100 pb-6">
          <span className="grid h-16 w-16 place-items-center rounded-2xl bg-gradient-to-r from-accent-400 to-accent-500 text-2xl font-bold text-white">
            {(user?.full_name ?? "P").charAt(0).toUpperCase()}
          </span>
          <div>
            <h2 className="text-xl font-bold text-ink-900">{user?.full_name ?? "Principal"}</h2>
            <p className="text-sm capitalize text-slate-500">
              {activeSchool?.role} · {activeSchool?.school_name}
            </p>
          </div>
        </div>
        <dl className="mt-6 grid gap-x-8 gap-y-5 sm:grid-cols-2">
          {rows.map((r) => (
            <div key={r.label}>
              <dt className="text-xs uppercase tracking-wide text-slate-400">{r.label}</dt>
              <dd className={`mt-1 font-medium text-ink-800 ${r.cap ? "capitalize" : ""}`}>{r.value}</dd>
            </div>
          ))}
        </dl>
      </Card>
    </>
  );
}
