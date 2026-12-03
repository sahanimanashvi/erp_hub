"use client";

import { useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { api } from "@skolar/api";
import { useModuleRecords } from "@principal/lib/records";

/**
 * Notices saved on the old /notices page, which wrote to the records store
 * (module "notices") that no board ever read, so they reached nobody. That page
 * is now a redirect to the Notice Board; this lists what it left behind, each
 * with a Publish button that posts it as a real announcement and marks the old
 * record as published. Nothing is deleted. Shows nothing once all are published.
 */

type OldNotice = {
  title?: string;
  body?: string;
  date?: string;
  audience?: string;
  published_announcement_id?: string;
};

/** The old form's audience words, in the announcements API's terms. */
const AUDIENCE: Record<string, { audience_type: string; audience_value?: string }> = {
  "School-wide": { audience_type: "school" },
  Students: { audience_type: "role", audience_value: "student" },
  Parents: { audience_type: "role", audience_value: "parent" },
  Staff: { audience_type: "role", audience_value: "staff" },
};

export function OldNoticesToPublish({ onPublished }: { onPublished?: (title: string) => void }) {
  const qc = useQueryClient();
  const { rows, update } = useModuleRecords<OldNotice>("notices");
  const [error, setError] = useState("");
  const pending = rows.filter((r) => !r.data.published_announcement_id && (r.data.title || r.data.body));

  const publish = useMutation({
    mutationFn: async (row: (typeof pending)[number]) => {
      const title = String(row.data.title || row.data.body || "").trim();
      const created = await api.postAnnouncement({
        title,
        body: String(row.data.body || row.data.title || "").trim(),
        ...(AUDIENCE[row.data.audience ?? ""] ?? AUDIENCE["School-wide"]),
      });
      await update({ id: row.id, data: { ...row.data, published_announcement_id: created.id } });
      return title;
    },
    onSuccess: (title) => {
      setError("");
      qc.invalidateQueries({ queryKey: ["announcements"] });
      qc.invalidateQueries({ queryKey: ["dashboard", "announcements"] });
      onPublished?.(title);
    },
    onError: (e) => setError(e instanceof Error ? e.message : "Couldn't publish the notice"),
  });

  if (pending.length === 0) return null;

  return (
    <section className="rounded-2xl border border-amber-200 bg-amber-50 p-5 shadow-sm sm:p-6">
      <h2 className="text-base font-bold text-ink-900">Notices saved on the old Notices page</h2>
      <p className="mt-1 text-sm text-slate-600">
        These were saved but never published, so no one has seen them. Publish one to put it on the boards now.
      </p>
      {error && <p className="mt-2 text-sm font-semibold text-rose-600">{error}</p>}
      <ul className="mt-4 divide-y divide-amber-200">
        {pending.map((r) => (
          <li key={r.id} className="flex flex-wrap items-start justify-between gap-3 py-3">
            <div className="min-w-0 flex-1">
              <p className="text-sm font-semibold text-ink-800">{r.data.title || r.data.body}</p>
              {r.data.body && r.data.title && <p className="line-clamp-2 text-xs text-slate-500">{r.data.body}</p>}
              <p className="mt-0.5 text-xs text-slate-400">
                {[r.data.audience || "School-wide", r.data.date].filter(Boolean).join(" · ")}
              </p>
            </div>
            <button
              type="button"
              onClick={() => publish.mutate(r)}
              disabled={publish.isPending}
              className="inline-flex h-9 shrink-0 items-center rounded-xl bg-emerald-600 px-5 text-sm font-semibold text-white transition hover:bg-emerald-700 disabled:opacity-50"
            >
              {publish.isPending && publish.variables?.id === r.id ? "Publishing…" : "Publish"}
            </button>
          </li>
        ))}
      </ul>
    </section>
  );
}
