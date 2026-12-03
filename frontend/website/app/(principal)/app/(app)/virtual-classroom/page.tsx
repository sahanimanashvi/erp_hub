"use client";

import { useMemo, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Video, Play, Link2, Users, ExternalLink, X, Loader2 } from "lucide-react";
import { api } from "@skolar/api";
import { Card, PageHeader, Spinner, EmptyState, ErrorState } from "@principal/components/ui";
import { Toast, useToast } from "@principal/components/actions";
import { LiveClass, jitsiRoom } from "@principal/components/LiveClass";

type Row = { sectionId: string; label: string; capacity: number; room: string };

export default function VirtualClassroomPage() {
  const qc = useQueryClient();
  const classesQ = useQuery({ queryKey: ["classes"], queryFn: () => api.classes() });
  const sectionsQ = useQuery({ queryKey: ["sections"], queryFn: () => api.sections() });
  const zoomQ = useQuery({ queryKey: ["setting", "virtual_zoom_links"], queryFn: () => api.getSetting("virtual_zoom_links") });
  const [live, setLive] = useState<Row | null>(null);
  const [zoomEdit, setZoomEdit] = useState<Row | null>(null);
  const [toast, notify] = useToast();

  const zoomLinks = useMemo(() => ((zoomQ.data?.value as Record<string, string> | undefined) ?? {}), [zoomQ.data]);

  const saveZoom = useMutation({
    mutationFn: (next: Record<string, string>) => api.putSetting("virtual_zoom_links", next),
    onSuccess: () => { qc.invalidateQueries({ queryKey: ["setting", "virtual_zoom_links"] }); setZoomEdit(null); },
  });

  const classById = useMemo(
    () => new Map((classesQ.data?.items ?? []).map((c) => [c.id, c.name])),
    [classesQ.data],
  );
  const rows = useMemo<Row[]>(
    () =>
      // In the order /sections returns them: class teaching order (Nursery, LKG,
      // UKG, Class 1 … 12), then section. A text sort put Class 10 before Class 2 (Teacher BUG-005).
      (sectionsQ.data?.items ?? [])
        .map((s) => ({
          sectionId: s.id,
          label: `${classById.get(s.class_id) ?? "Class"} · ${s.name}`,
          capacity: s.capacity,
          room: jitsiRoom(s.id),
        })),
    [sectionsQ.data, classById],
  );

  const loading = classesQ.isLoading || sectionsQ.isLoading;

  function copyLink(r: Row) {
    const url = `${location.origin}/virtual-classroom?join=${r.sectionId}`;
    navigator.clipboard?.writeText(url).then(
      () => notify("Join link copied — share it with the class"),
      () => notify("Couldn’t copy the link"),
    );
  }

  function persistZoom(sectionId: string, url: string) {
    const next = { ...zoomLinks };
    if (url.trim()) next[sectionId] = url.trim();
    else delete next[sectionId];
    saveZoom.mutate(next, { onSuccess: () => notify(url.trim() ? "Zoom link saved ✓" : "Zoom link removed") });
  }

  return (
    <>
      <PageHeader
        title="Virtual Classroom"
      />

      {loading ? (
        <Spinner />
      ) : classesQ.isError || sectionsQ.isError ? (
        <ErrorState message="Couldn’t load classes. Please try again." />
      ) : rows.length === 0 ? (
        <EmptyState title="No sections yet" hint="Add classes & sections in Academics to host live classes." />
      ) : (
        <Card className="overflow-hidden p-0">
          {/* The list scrolls inside the card under a fixed header, so a long one
              fits the page (sheet round 9, BUG-30). */}
          <div className="max-h-[70vh] overflow-auto">
            <table className="w-full text-sm">
              <thead className="sticky top-0 z-10 bg-white">
                <tr className="border-b border-slate-100 text-left text-xs font-semibold uppercase tracking-wide text-slate-400">
                  <th className="px-6 py-3.5">Class · Section</th>
                  <th className="px-6 py-3.5">Capacity</th>
                  <th className="px-6 py-3.5">Zoom link</th>
                  <th className="px-6 py-3.5 text-right">Actions</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((r) => {
                  const zoom = zoomLinks[r.sectionId];
                  return (
                    <tr key={r.sectionId} className="border-b border-slate-50 align-middle transition last:border-0 hover:bg-slate-50/60">
                      <td className="px-6 py-3.5 font-medium text-ink-800">
                        <span className="inline-flex items-center gap-2"><Video className="h-4 w-4 text-brand-600" /> {r.label}</span>
                      </td>
                      <td className="px-6 py-3.5 text-ink-700"><span className="inline-flex items-center gap-1.5"><Users className="h-4 w-4 text-slate-400" /> {r.capacity}</span></td>
                      <td className="px-6 py-3.5">
                        {zoom ? (
                          <a href={zoom} target="_blank" rel="noreferrer" className="inline-flex max-w-[220px] items-center gap-1.5 truncate text-xs font-semibold text-brand-600 hover:underline"><ExternalLink className="h-3.5 w-3.5 shrink-0" /> {zoom.replace(/^https?:\/\//, "")}</a>
                        ) : (
                          <span className="text-xs text-slate-400">Not set</span>
                        )}
                      </td>
                      <td className="px-6 py-3.5 text-right">
                        <div className="inline-flex items-center gap-2">
                          {zoom && (
                            <a href={zoom} target="_blank" rel="noreferrer" className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-brand-200 px-2.5 text-xs font-semibold text-brand-700 transition hover:bg-brand-50">
                              <ExternalLink className="h-3.5 w-3.5" /> Join Zoom
                            </a>
                          )}
                          <button onClick={() => setZoomEdit(r)} className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-slate-200 px-2.5 text-xs font-semibold text-ink-700 transition hover:bg-slate-50">
                            <Link2 className="h-3.5 w-3.5" /> {zoom ? "Edit Zoom" : "Add Zoom"}
                          </button>
                          <button onClick={() => copyLink(r)} className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-slate-200 px-2.5 text-xs font-semibold text-ink-700 transition hover:bg-slate-50">
                            <Link2 className="h-3.5 w-3.5" /> Copy link
                          </button>
                          <button onClick={() => setLive(r)} className="inline-flex h-8 items-center gap-1.5 rounded-lg bg-gradient-to-r from-accent-400 to-accent-500 px-3 text-xs font-semibold text-white transition hover:brightness-95">
                            <Play className="h-3.5 w-3.5" /> Start class
                          </button>
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </Card>
      )}

      {live && (
        <LiveClass room={live.room} title={live.label} displayName="Teacher (Principal)" onClose={() => setLive(null)} />
      )}
      {zoomEdit && (
        <ZoomLinkModal
          label={zoomEdit.label}
          current={zoomLinks[zoomEdit.sectionId] ?? ""}
          saving={saveZoom.isPending}
          onSave={(url) => persistZoom(zoomEdit.sectionId, url)}
          onClose={() => setZoomEdit(null)}
        />
      )}
      <Toast message={toast} />
    </>
  );
}

function ZoomLinkModal({ label, current, saving, onSave, onClose }: {
  label: string; current: string; saving: boolean; onSave: (url: string) => void; onClose: () => void;
}) {
  const [url, setUrl] = useState(current);
  const valid = !url.trim() || /^https?:\/\/\S+/i.test(url.trim());
  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4" onClick={saving ? undefined : onClose}>
      <div className="w-full max-w-md rounded-2xl bg-white shadow-xl" onClick={(e) => e.stopPropagation()}>
        <div className="flex items-center justify-between border-b border-slate-100 px-5 py-4">
          <h3 className="text-base font-bold text-ink-900">Zoom link · {label}</h3>
          <button onClick={onClose} disabled={saving} className="grid h-8 w-8 place-items-center rounded-lg text-slate-400 hover:bg-slate-100 disabled:opacity-40"><X className="h-4 w-4" /></button>
        </div>
        <div className="px-5 py-4">
          <label className="mb-1.5 block text-xs font-medium text-slate-500">Zoom meeting link</label>
          <input value={url} onChange={(e) => setUrl(e.target.value)} placeholder="https://zoom.us/j/1234567890" className="w-full rounded-xl border border-slate-200 px-3 py-2.5 text-sm outline-none focus:border-brand-400 focus:ring-2 focus:ring-brand-100" />
          {!valid && <p className="mt-1.5 text-xs text-rose-600">Enter a valid link starting with http(s)://</p>}
          <p className="mt-1.5 text-xs text-slate-400">Students see a “Join Zoom” button for this section. Leave blank and save to remove it.</p>
        </div>
        <div className="flex justify-end gap-2 border-t border-slate-100 px-5 py-3">
          <button onClick={onClose} disabled={saving} className="inline-flex h-10 items-center rounded-xl border border-slate-200 bg-white px-4 text-sm font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-50">Cancel</button>
          <button onClick={() => valid && onSave(url)} disabled={saving || !valid} className="inline-flex h-10 items-center gap-2 rounded-xl bg-gradient-to-r from-accent-400 to-accent-500 px-4 text-sm font-semibold text-white hover:brightness-95 disabled:opacity-60">{saving ? <><Loader2 className="h-4 w-4 animate-spin" /> Saving…</> : "Save"}</button>
        </div>
      </div>
    </div>
  );
}
