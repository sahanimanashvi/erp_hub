"use client";

import { useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { api } from "@skolar/api";
import { BedDouble } from "lucide-react";
import { FilterBar, FilterSelect, Pager } from "@skolar/ui";
import Link from "@principal/link";
import { Card, EmptyState, ErrorState, PageHeader, Spinner, StatCard, StatsBar } from "@principal/components/ui";
import { useModuleRecords } from "@principal/lib/records";
import { useClampedOffset } from "@principal/lib/ops-filters";

/**
 * The Hostel register: every room, its beds and who sleeps in them, read from
 * Rooms & Beds (/api/erp/hostel/rooms), so the two pages cannot disagree (HOS-039).
 * It was a separate list typed in by hand (/api/erp/records/hostel), where a room
 * added in Rooms & Beds never appeared and Occupied could be typed past Capacity.
 * Rooms are added and beds given out in Rooms & Beds; this page only reads them.
 * Rows typed into the old list are still stored and shown at the foot, read-only.
 */

const PER = 25;
const blockKey = (name?: unknown) => String(name ?? "").trim().toLowerCase();
const th = "px-5 py-3 font-semibold";

type OldRow = { block?: unknown; room?: unknown; capacity?: unknown; occupied?: unknown; warden?: unknown };
const fmt = (v: unknown) => (v === null || v === undefined || v === "" ? "—" : String(v));

export default function Page() {
  const q = useQuery({ queryKey: ["hostel", "rooms"], queryFn: api.hostelRooms });
  // The warden is set per block under Hostel Setup; Rooms & Beds does not hold one.
  const setupBlocks = useModuleRecords<{ name?: string; warden?: string }>("hostel-block");
  const typed = useModuleRecords<OldRow>("hostel");
  const wardenOf = useMemo(() => {
    const m = new Map<string, string>();
    for (const r of setupBlocks.rows) if (String(r.data.warden ?? "").trim()) m.set(blockKey(r.data.name), String(r.data.warden).trim());
    return m;
  }, [setupBlocks.rows]);

  const [block, setBlock] = useState("");
  const all = useMemo(
    () => (q.data?.rooms ?? []).slice().sort((a, b) =>
      a.block.localeCompare(b.block) || a.room_no.localeCompare(b.room_no, undefined, { numeric: true })),
    [q.data],
  );
  const rooms = all.filter((r) => !block || r.block === block);
  const [offset, setOffset] = useClampedOffset(rooms.length, PER, block);
  const pageRooms = rooms.slice(offset, offset + PER);
  const t = q.data?.totals;

  if (q.isLoading) return <Spinner />;
  if (q.isError) return <ErrorState message="Could not load the hostel rooms." />;

  return (
    <>
      <PageHeader title="Residents" subtitle="Manage hostel blocks, rooms and occupancy." />
      <StatsBar
        actions={
          <Link href="/hostel/rooms" className="inline-flex h-11 items-center gap-2 rounded-xl bg-gradient-to-r from-accent-400 to-accent-500 px-5 text-sm font-semibold text-white transition hover:brightness-95">
            <BedDouble className="h-4 w-4" /> Rooms &amp; Beds
          </Link>
        }
      >
        <StatCard label="Rooms" value={t?.rooms ?? 0} />
        <StatCard label="Beds" value={t?.beds ?? 0} />
        <StatCard label="Occupied" value={t?.occupied ?? 0} />
        <StatCard label="Free" value={t?.free ?? 0} />
      </StatsBar>

      <Card className="mt-6 p-0">
        <div className="space-y-3 border-b border-slate-100 px-5 py-4">
          <div>
            <h2 className="font-semibold text-ink-900">Rooms <span className="text-sm font-normal text-slate-400">· {rooms.length} of {all.length}</span></h2>
            <p className="mt-0.5 text-sm text-slate-500">The rooms and residents in Rooms &amp; Beds. Add a room or give out a bed there and it shows here.</p>
          </div>
          <FilterBar active={block ? 1 : 0} onClear={() => setBlock("")}>
            <FilterSelect label="Block" value={block} onChange={setBlock} allLabel="All blocks" options={(q.data?.blocks ?? []).map((b) => ({ value: b.block, label: b.block }))} />
          </FilterBar>
        </div>
        {rooms.length === 0 ? (
          <EmptyState title={all.length === 0 ? "No rooms yet" : "No matches"} hint={all.length === 0 ? "Add the hostel's rooms under Hostel > Rooms & Beds." : "Try another block, or clear the filter."} />
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[760px] text-sm">
              <thead>
                <tr className="text-left text-xs uppercase tracking-wide text-slate-400">
                  <th className={th}>Block</th><th className={th}>Room No.</th><th className={th}>Capacity</th><th className={th}>Occupied</th><th className={th}>Free</th><th className={th}>Residents</th><th className={th}>Warden</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {pageRooms.map((r) => {
                  const residents = r.bed_list.filter((b) => b.resident);
                  return (
                    <tr key={r.id} className="hover:bg-slate-50/50">
                      <td className="px-5 py-3 font-semibold text-ink-800">{r.block}</td>
                      <td className="px-5 py-3 text-ink-700">
                        {r.room_no}
                        {r.status !== "active" && <span className="ml-2 rounded-md bg-amber-50 px-2 py-0.5 text-xs font-medium capitalize text-amber-700">{r.status}</span>}
                      </td>
                      <td className="px-5 py-3 text-ink-700">{r.beds}</td>
                      <td className="px-5 py-3 text-ink-700">{r.occupied}</td>
                      <td className="px-5 py-3 text-ink-700">{r.free}</td>
                      <td className="px-5 py-3 text-ink-700">
                        {residents.length === 0 ? <span className="text-slate-400">—</span> : residents.map((b) => `Bed ${b.bed_no}: ${b.resident!.name}`).join(", ")}
                      </td>
                      <td className="px-5 py-3 text-ink-700">{wardenOf.get(blockKey(r.block)) ?? "—"}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
        <Pager offset={offset} limit={PER} total={rooms.length} onOffset={setOffset} />
      </Card>

      {typed.rows.length > 0 && (
        <Card className="mt-6 p-0">
          <div className="border-b border-slate-100 px-5 py-4">
            <h2 className="font-semibold text-ink-900">Typed into the old register <span className="text-sm font-normal text-slate-400">· {typed.rows.length}</span></h2>
            <p className="mt-0.5 text-sm text-slate-500">These were typed in by hand before this page read Rooms &amp; Beds. They are kept as typed but not counted above. Add each real room in Rooms &amp; Beds.</p>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full min-w-[640px] text-sm">
              <thead>
                <tr className="text-left text-xs uppercase tracking-wide text-slate-400">
                  <th className={th}>Block</th><th className={th}>Room No.</th><th className={th}>Capacity</th><th className={th}>Occupied</th><th className={th}>Warden</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {typed.rows.map((r) => (
                  <tr key={r.id}>
                    <td className="px-5 py-3 font-semibold text-ink-800">{fmt(r.data.block)}</td>
                    <td className="px-5 py-3 text-ink-700">{fmt(r.data.room)}</td>
                    <td className="px-5 py-3 text-ink-700">{fmt(r.data.capacity)}</td>
                    <td className="px-5 py-3 text-ink-700">{fmt(r.data.occupied)}</td>
                    <td className="px-5 py-3 text-ink-700">{fmt(r.data.warden)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Card>
      )}
    </>
  );
}
