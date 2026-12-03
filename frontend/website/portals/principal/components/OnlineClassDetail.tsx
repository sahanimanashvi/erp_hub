"use client";

/**
 * The View Details popup for one online class, shared by the schedule screen and
 * the all-classes screen so the two show the same particulars.
 *
 * Read-only, and read from the stored row rather than any option list: a class
 * whose teacher has since left still reads correctly, because the label was
 * captured when it was scheduled.
 */

import { Check, Copy, ExternalLink, Pencil } from "lucide-react";
import {
  ONLINE_CLASS_STATUS_BADGE, ONLINE_CLASS_STATUS_LABEL,
  classStatus, fmtClassDate, fmtClassTime, linkNote, meetingLink, type OnlineClassRow,
} from "@skolar/api";
import { fmtCreated } from "@principal/lib/online-classes";
import { ModalShell } from "@principal/components/actions";

function Row({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="flex items-start justify-between gap-4 border-b border-slate-50 py-2.5 last:border-0">
      <dt className="shrink-0 text-xs font-semibold uppercase tracking-wide text-slate-400">{label}</dt>
      <dd className="min-w-0 text-right text-sm font-medium text-slate-800">{children}</dd>
    </div>
  );
}

export function OnlineClassDetail({ row, copied, onClose, onCopy, onEdit }: {
  row: OnlineClassRow;
  copied: boolean;
  onClose: () => void;
  onCopy: (url: string) => void;
  /** Omit on read-only screens and no Edit button is offered. */
  onEdit?: () => void;
}) {
  const url = meetingLink(row);
  const status = classStatus(row);

  return (
    <ModalShell title={row.title || "Online class"} subtitle="Scheduled online class" onClose={onClose}>
      <div className="px-6 py-5">
        <dl>
          <Row label="Status">
            <span className={`inline-flex rounded-full px-2.5 py-0.5 text-xs font-semibold ${ONLINE_CLASS_STATUS_BADGE[status]}`}>
              {ONLINE_CLASS_STATUS_LABEL[status]}
            </span>
          </Row>
          <Row label="Session">{row.session_name || "—"}</Row>
          <Row label="Class">{row.class_name || "—"}</Row>
          <Row label="Section">{row.section_name || "—"}</Row>
          <Row label="Subject">{row.subject_name || "—"}</Row>
          <Row label="Teacher">{row.teacher_name || "—"}</Row>
          <Row label="Date">{fmtClassDate(row.class_date)}</Row>
          <Row label="Time">{fmtClassTime(row.start_time)} – {fmtClassTime(row.end_time)}</Row>
          <Row label="Created">{fmtCreated(row.created_at)}</Row>
        </dl>

        <div className="mt-4 rounded-xl border border-slate-100 bg-slate-50/60 p-3">
          <p className="mb-1.5 text-xs font-semibold uppercase tracking-wide text-slate-400">Meeting Link</p>
          {url && (
            <>
              {/* break-all, not truncate: the point of showing it here is that it
                  can be read and selected by hand when the clipboard is blocked. */}
              <p className="break-all text-sm text-slate-700">{url}</p>
              <p className="mt-1.5 text-xs text-slate-400">{linkNote(row)}</p>
            </>
          )}
        </div>

        <div className="mt-5 flex flex-wrap items-center justify-end gap-3 border-t border-slate-100 pt-5">
          {onEdit && (
            <button
              onClick={onEdit}
              className="inline-flex h-11 items-center gap-2 rounded-xl border border-slate-200 bg-white px-4 text-sm font-semibold text-slate-700 transition hover:bg-slate-50"
            >
              <Pencil className="h-4 w-4" /> Edit
            </button>
          )}
          {url && (
            <>
              <button
                onClick={() => onCopy(url)}
                className="inline-flex h-11 items-center gap-2 rounded-xl border border-slate-200 bg-white px-4 text-sm font-semibold text-slate-700 transition hover:bg-slate-50"
              >
                {copied
                  ? <><Check className="h-4 w-4 text-emerald-600" /> Copied</>
                  : <><Copy className="h-4 w-4" /> Copy link</>}
              </button>
              <a
                href={url} target="_blank" rel="noreferrer"
                className="inline-flex h-11 items-center gap-2 rounded-xl bg-brand-600 px-5 text-sm font-semibold text-white transition hover:bg-brand-700"
              >
                <ExternalLink className="h-4 w-4" /> Join
              </a>
            </>
          )}
        </div>
      </div>
    </ModalShell>
  );
}
