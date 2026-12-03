"use client";

import { useMemo, useState } from "react";
import {
  BedDouble, Building2, Plus, Trash2, Utensils, X, Pencil, Users,
  Settings2, LineChart, ClipboardList, BarChart3, Download,
} from "lucide-react";
import { Card, PageHeader, StatCard, statGrid } from "@principal/components/ui";
import { useSchools } from "@principal/lib/schools";
import { FormModal, ConfirmModal, ModalShell as InfoModal, Toast, useToast, downloadCsv } from "@principal/components/actions";
import { useModuleRecords } from "@principal/lib/records";
import { nameProblem } from "@principal/lib/transport-rules";
import { PhoneInput, isIndianPhone, sanitizePhone } from "@principal/components/forms";
import { useQuery } from "@tanstack/react-query";
import { api } from "@skolar/api";

const inp =
  "w-full rounded-xl border border-slate-200 px-3.5 py-2.5 text-sm text-ink-800 outline-none placeholder:text-slate-400 focus:border-brand-500 focus:ring-2 focus:ring-brand-100";

const money = (n: number) => `₹${n.toLocaleString("en-IN")}`;

// rooms / capacity / occupied are what older saves typed in; nothing reads them
// now. A block's numbers are counted from its real rooms in Rooms & Beds.
// hostel (the hostel the block belongs to) and floors (how many) were added in sheet
// round 11, BUG-134; a block saved before then has neither, and shows "—".
type BlockData = { name: string; type: "Boys" | "Girls" | "Co-ed"; rooms?: number; capacity?: number; occupied?: number; warden: string; hostel?: string; floors?: number; status: "Active" | "Inactive" };
// A hostel: the top of the flow (sheet round 11, BUG-134 step 1), above its blocks.
type HostelData = { name: string; type: "Boys" | "Girls" | "Co-ed"; wardenName: string; wardenPhone: string; status: "Active" | "Inactive" };
// rooms (how many rooms of this type) and ac were added in sheet round 9, BUG-129;
// a type saved before then has neither, and shows "—".
type RoomTypeData = { type: string; beds: number; fee: number; deposit: number; rooms?: number; ac?: "AC" | "Non-AC"; status: "Active" | "Inactive" };
type MealData = { name: string; timing: string; veg: "Veg & Non-Veg" | "Veg Only" | "Non-Veg Only"; fee: number; inCharge: string; status: "Active" | "Inactive" };
type WardenData = { name: string; phone: string; block: string; role: "Chief Warden" | "Assistant Warden"; status: "Active" | "Inactive" };
type PolicyData = { label: string; value: string };

type Block = BlockData & { id: string };
type Hostel = HostelData & { id: string };
/** A block as the page shows it: its Setup entry, if any, and the counts of its real rooms. */
type BlockRow = { id: string; block: Block | null; name: string; type: Block["type"] | null; rooms: number; capacity: number; occupied: number; warden: string };
const blockKey = (name: string) => name.trim().toLowerCase();
type RoomType = RoomTypeData & { id: string };
type MealPlan = MealData & { id: string };
type Warden = WardenData & { id: string };
type Policy = PolicyData & { id: string };

const th = "py-3 pr-3 text-xs font-semibold uppercase tracking-wide text-slate-400";
const iconBtn = "grid h-8 w-8 place-items-center rounded-lg transition";

export default function HostelSetupPage() {
  const { active } = useSchools();
  // Five `useState(SEED_…)` arrays used to stand in for the hostel's master
  // data, so adding a block or a warden looked saved and was gone on reload.
  // Each list is now its own module in the tenant-scoped record store.
  const blockStore = useModuleRecords<BlockData>("hostel-block");
  const hostelStore = useModuleRecords<HostelData>("hostel-hostel");
  const roomTypeStore = useModuleRecords<RoomTypeData>("hostel-room-type");
  const mealStore = useModuleRecords<MealData>("hostel-meal");
  const wardenStore = useModuleRecords<WardenData>("hostel-warden");
  const policyStore = useModuleRecords<PolicyData>("hostel-policy");
  const blocks = useMemo<Block[]>(() => blockStore.rows.map((r) => ({ id: r.id, ...r.data })), [blockStore.rows]);
  const hostels = useMemo<Hostel[]>(() => hostelStore.rows.map((r) => ({ id: r.id, ...r.data })), [hostelStore.rows]);
  const blocksOf = (h: string) => blocks.filter((b) => blockKey(b.hostel ?? "") === blockKey(h));
  // The same rooms and residents Rooms & Beds shows, so the two pages agree.
  const roomsQ = useQuery({ queryKey: ["hostel", "rooms"], queryFn: api.hostelRooms });
  const blockRows = useMemo<BlockRow[]>(() => {
    const tallies = new Map((roomsQ.data?.blocks ?? []).map((t) => [blockKey(t.block), t]));
    const rows: BlockRow[] = blocks.map((b) => {
      const t = tallies.get(blockKey(b.name));
      tallies.delete(blockKey(b.name));
      return { id: b.id, block: b, name: b.name, type: b.type, rooms: t?.rooms ?? 0, capacity: t?.beds ?? 0, occupied: t?.occupied ?? 0, warden: b.warden };
    });
    // A block that has rooms but was never added here still holds residents.
    for (const t of tallies.values()) {
      rows.push({ id: `rooms:${t.block}`, block: null, name: t.block, type: null, rooms: t.rooms, capacity: t.beds, occupied: t.occupied, warden: "—" });
    }
    return rows;
  }, [blocks, roomsQ.data]);
  const roomTypes = useMemo<RoomType[]>(() => roomTypeStore.rows.map((r) => ({ id: r.id, ...r.data })), [roomTypeStore.rows]);
  const meals = useMemo<MealPlan[]>(() => mealStore.rows.map((r) => ({ id: r.id, ...r.data })), [mealStore.rows]);
  const wardens = useMemo<Warden[]>(() => wardenStore.rows.map((r) => ({ id: r.id, ...r.data })), [wardenStore.rows]);
  const policies = useMemo<Policy[]>(() => policyStore.rows.map((r) => ({ id: r.id, ...r.data })), [policyStore.rows]);

  // Each form holds either the row being edited or "new" — the pencil used to
  // flash "Editing …" and change nothing, which is the same lie as a fake save.
  const [hostelForm, setHostelForm] = useState<null | Hostel | "new">(null);
  const [blockForm, setBlockForm] = useState<null | Block | "new">(null);
  const [roomForm, setRoomForm] = useState<null | RoomType | "new">(null);
  const [mealForm, setMealForm] = useState<null | MealPlan | "new">(null);
  const [wardenForm, setWardenForm] = useState<null | Warden | "new">(null);
  const [policyMgr, setPolicyMgr] = useState(false);
  const [policyForm, setPolicyForm] = useState<null | Policy | "new">(null);
  const [policyDel, setPolicyDel] = useState<Policy | null>(null);
  const [qa, setQa] = useState<null | "report">(null);
  const [toast, flash] = useToast();

  /** Every write goes through here so a failed save says so instead of looking done. */
  async function save(run: () => Promise<unknown>, done: string) {
    try { await run(); flash(done); }
    catch (e) { flash(e instanceof Error ? e.message : "Couldn't save"); }
  }
  const editingHostel = hostelForm && hostelForm !== "new" ? hostelForm : null;
  const editingBlock = blockForm && blockForm !== "new" ? blockForm : null;
  const editingRoom = roomForm && roomForm !== "new" ? roomForm : null;
  const editingMeal = mealForm && mealForm !== "new" ? mealForm : null;
  const editingWarden = wardenForm && wardenForm !== "new" ? wardenForm : null;
  const editingPolicy = policyForm && policyForm !== "new" ? policyForm : null;
  const emptyNote = (s: { isLoading: boolean; isError: boolean }, noun: string) =>
    s.isLoading ? `Loading ${noun}…` : s.isError ? `Couldn't load ${noun}.` : `No ${noun} configured yet.`;

  function exportHostel() {
    downloadCsv(
      "hostel-blocks",
      ["Block", "Type", "Rooms", "Capacity", "Occupied", "Vacant", "Warden", "Status"],
      blockRows.map((b) => [b.name, b.type ?? "", b.rooms, b.capacity, b.occupied, b.capacity - b.occupied, b.warden, b.block?.status ?? "Not set up"]),
    );
    flash("Hostel data exported");
  }

  const totals = roomsQ.data?.totals;
  const totalRooms = totals?.rooms ?? 0;
  const totalCapacity = totals?.beds ?? 0;
  const totalOccupied = totals?.occupied ?? 0;
  const vacant = totals?.free ?? 0;
  const occPct = totalCapacity ? (totalOccupied / totalCapacity) * 100 : 0;

  const stats = [
    { label: "Hostels", value: blockRows.length, note: "Blocks" },
    { label: "Rooms", value: totalRooms, note: "Total Rooms" },
    { label: "Capacity", value: totalCapacity, note: "Total Beds" },
    { label: "Occupied", value: totalOccupied, note: `${occPct.toFixed(2)}% Occupied` },
    { label: "Vacant Beds", value: vacant, note: `${(100 - occPct).toFixed(2)}% Vacant` },
    { label: "Wardens", value: wardens.length, note: "Active" },
  ];

  const vegPill = (v: MealPlan["veg"]) => v === "Veg Only" ? "bg-emerald-50 text-emerald-700" : v === "Non-Veg Only" ? "bg-rose-50 text-rose-700" : "bg-amber-50 text-amber-700";

  return (
    <>
      <PageHeader
        title="Hostel Setup"
        subtitle={`Blocks, room types, and mess configuration for ${active.name || "your school"}.`}
        action={
          <div className="flex flex-wrap items-center gap-2">
            <button data-feedback="off" onClick={() => setQa("report")} className="inline-flex h-11 items-center gap-2 rounded-xl border border-slate-200 bg-white px-4 text-sm font-semibold text-slate-700 transition hover:bg-slate-50"><BarChart3 className="h-4 w-4" /> Occupancy Report</button>
            <button data-feedback="off" onClick={exportHostel} className="inline-flex h-11 items-center gap-2 rounded-xl border border-slate-200 bg-white px-4 text-sm font-semibold text-slate-700 transition hover:bg-slate-50"><Download className="h-4 w-4" /> Export Hostel Data</button>
          </div>
        }
      />

      {/* KPIs */}
      <div className={statGrid}>
        {stats.map((s) => <StatCard key={s.label} label={s.label} value={s.value} hint={s.note} />)}
      </div>

      {/* Hostels (sheet round 11, BUG-134 step 1): name, type and warden, then its blocks and floors. */}
      <Card className="mt-6">
        <SectionHead icon={<Building2 className="h-5 w-5" />} accent="bg-brand-50 text-brand-600" title="Hostels" onAdd={() => setHostelForm("new")} addLabel="Add Hostel" />
        <div className="overflow-x-auto">
          <table className="w-full min-w-[720px] text-sm">
            <thead><tr className="border-b border-slate-200 text-left">
              <th className={th}>Hostel Name</th><th className={th}>Type</th><th className={th}>Warden</th><th className={th}>Warden Mobile</th><th className={th}>Blocks</th><th className={th}>Status</th><th className={`${th} text-right`}>Actions</th>
            </tr></thead>
            <tbody className="divide-y divide-slate-100">
              {hostels.map((h) => {
                const own = blocksOf(h.name);
                return (
                  <tr key={h.id} className="hover:bg-slate-50/60">
                    <td className="py-3.5 pr-3 font-medium text-ink-800">{h.name}</td>
                    <td className="py-3.5 pr-3 text-ink-700">{h.type}</td>
                    <td className="py-3.5 pr-3 text-ink-700">{h.wardenName}</td>
                    <td className="py-3.5 pr-3 tabular-nums text-ink-700">{h.wardenPhone}</td>
                    <td className="py-3.5 pr-3 text-ink-700">{own.length ? `${own.length}: ${own.map((b) => b.name).join(", ")}` : "—"}</td>
                    <td className="py-3.5 pr-3"><StatusPill on={h.status === "Active"} onClick={() => { const { id, ...data } = h; save(() => hostelStore.update({ id, data: { ...data, status: data.status === "Active" ? "Inactive" : "Active" } }), "Hostel updated"); }} /></td>
                    <td className="py-3.5 pr-1"><RowActions onEdit={() => setHostelForm(h)} onDelete={() => own.length ? flash(`${h.name} still has ${own.length} block${own.length === 1 ? "" : "s"}. Move or remove them first.`) : save(() => hostelStore.remove(h.id), "Hostel removed")} /></td>
                  </tr>
                );
              })}
              {hostels.length === 0 && <tr><td colSpan={7} className="py-8 text-center text-sm text-slate-400">{emptyNote(hostelStore, "hostels")}</td></tr>}
            </tbody>
          </table>
        </div>
      </Card>

      {/* Blocks + Room Types */}
      <div className="mt-6 grid gap-6 xl:grid-cols-2">
        <Card>
          <SectionHead icon={<Building2 className="h-5 w-5" />} accent="bg-brand-50 text-brand-600" title="Hostel Blocks" onAdd={() => setBlockForm("new")} addLabel="Add Block" />
          <div className="overflow-x-auto">
            <table className="w-full min-w-[820px] text-sm">
              <thead><tr className="border-b border-slate-200 text-left">
                <th className={th}>Block Name</th><th className={th}>Hostel</th><th className={th}>Floors</th><th className={th}>Type</th><th className={th}>Rooms</th><th className={th}>Capacity</th><th className={th}>Occupancy</th><th className={th}>Warden</th><th className={th}>Status</th><th className={`${th} text-right`}>Actions</th>
              </tr></thead>
              <tbody className="divide-y divide-slate-100">
                {blockRows.map((b) => {
                  const pct = b.capacity ? Math.round((b.occupied / b.capacity) * 100) : 0;
                  const setUp = b.block;
                  return (
                    <tr key={b.id} className="hover:bg-slate-50/60">
                      <td className="py-3.5 pr-3 font-medium text-ink-800">{b.name}</td>
                      <td className="py-3.5 pr-3 text-ink-700">{b.block?.hostel || "—"}</td>
                      <td className="py-3.5 pr-3 text-ink-700">{b.block?.floors || "—"}</td>
                      <td className="py-3.5 pr-3">{b.type ? <span className={`inline-flex rounded-full px-2.5 py-0.5 text-xs font-medium ${b.type === "Boys" ? "bg-blue-100 text-blue-700" : b.type === "Co-ed" ? "bg-slate-100 text-slate-700" : "bg-pink-100 text-pink-700"}`}>{b.type}</span> : <span className="text-slate-400">—</span>}</td>
                      <td className="py-3.5 pr-3 text-ink-700">{b.rooms}</td>
                      <td className="py-3.5 pr-3 text-ink-700">{b.capacity}</td>
                      <td className="py-3.5 pr-3">
                        <p className="text-xs font-medium text-ink-700">{b.occupied} ({pct}%)</p>
                        <div className="mt-1 h-1.5 w-24 overflow-hidden rounded-full bg-slate-100"><div className={`h-full rounded-full ${b.type === "Girls" ? "bg-pink-500" : "bg-brand-500"}`} style={{ width: `${pct}%` }} /></div>
                      </td>
                      <td className="py-3.5 pr-3 text-ink-700">{b.warden}</td>
                      {setUp ? (
                        <>
                          <td className="py-3.5 pr-3"><StatusPill on={setUp.status === "Active"} onClick={() => { const { id, ...data } = setUp; save(() => blockStore.update({ id, data: { ...data, status: data.status === "Active" ? "Inactive" : "Active" } }), "Block updated"); }} /></td>
                          <td className="py-3.5 pr-1"><RowActions onEdit={() => setBlockForm(setUp)} onDelete={() => save(() => blockStore.remove(setUp.id), "Block removed")} /></td>
                        </>
                      ) : (
                        <td colSpan={2} className="py-3.5 pr-1 text-right text-xs text-slate-400">Only in Rooms &amp; Beds</td>
                      )}
                    </tr>
                  );
                })}
                {blockRows.length === 0 && <tr><td colSpan={10} className="py-8 text-center text-sm text-slate-400">{emptyNote(blockStore, "blocks")}</td></tr>}
              </tbody>
            </table>
          </div>
        </Card>

        <Card>
          <SectionHead icon={<BedDouble className="h-5 w-5" />} accent="bg-brand-50 text-brand-600" title="Room Types" onAdd={() => setRoomForm("new")} addLabel="Add Room Type" />
          <div className="overflow-x-auto">
            <table className="w-full min-w-[720px] text-sm">
              <thead><tr className="border-b border-slate-200 text-left">
                <th className={th}>Type</th><th className={th}>AC / Non-AC</th><th className={th}>Rooms</th><th className={th}>Capacity / Beds</th><th className={th}>Fee Per Month</th><th className={th}>Security Deposit</th><th className={th}>Status</th><th className={`${th} text-right`}>Actions</th>
              </tr></thead>
              <tbody className="divide-y divide-slate-100">
                {roomTypes.map((r) => (
                  <tr key={r.id} className="hover:bg-slate-50/60">
                    <td className="py-3.5 pr-3 font-medium text-ink-800">{r.type}</td>
                    <td className="py-3.5 pr-3">{r.ac ? <span className={`inline-flex rounded-full px-2.5 py-0.5 text-xs font-medium ${r.ac === "AC" ? "bg-sky-50 text-sky-700" : "bg-slate-100 text-slate-600"}`}>{r.ac}</span> : <span className="text-slate-400">—</span>}</td>
                    <td className="py-3.5 pr-3 text-ink-700">{r.rooms ?? "—"}</td>
                    <td className="py-3.5 pr-3 text-ink-700">{r.beds} {r.beds === 1 ? "bed" : "beds"}</td>
                    <td className="py-3.5 pr-3 font-semibold tabular-nums text-slate-700">{money(r.fee)}</td>
                    <td className="py-3.5 pr-3 tabular-nums text-ink-700">{money(r.deposit)}</td>
                    <td className="py-3.5 pr-3"><StatusPill on={r.status === "Active"} onClick={() => { const { id, ...data } = r; save(() => roomTypeStore.update({ id, data: { ...data, status: data.status === "Active" ? "Inactive" : "Active" } }), "Room type updated"); }} /></td>
                    <td className="py-3.5 pr-1"><RowActions onEdit={() => setRoomForm(r)} onDelete={() => save(() => roomTypeStore.remove(r.id), "Room type removed")} /></td>
                  </tr>
                ))}
                {roomTypes.length === 0 && <tr><td colSpan={8} className="py-8 text-center text-sm text-slate-400">{emptyNote(roomTypeStore, "room types")}</td></tr>}
              </tbody>
            </table>
          </div>
        </Card>
      </div>

      {/* Meals + Wardens */}
      <div className="mt-6 grid gap-6 xl:grid-cols-2">
        <Card>
          <SectionHead icon={<Utensils className="h-5 w-5" />} accent="bg-emerald-50 text-emerald-600" title="Mess & Meal Plan" onAdd={() => setMealForm("new")} addLabel="Add Meal Plan" />
          <div className="overflow-x-auto">
            <table className="w-full min-w-[680px] text-sm">
              <thead><tr className="border-b border-slate-200 text-left">
                <th className={th}>Meal Plan</th><th className={th}>Mess Timing</th><th className={th}>Veg / Non-Veg</th><th className={th}>Monthly Mess Fee</th><th className={th}>Mess In-charge</th><th className={th}>Status</th><th className={`${th} text-right`}>Actions</th>
              </tr></thead>
              <tbody className="divide-y divide-slate-100">
                {meals.map((m) => (
                  <tr key={m.id} className="hover:bg-slate-50/60">
                    <td className="py-3.5 pr-3 font-medium text-ink-800">{m.name}</td>
                    <td className="py-3.5 pr-3 text-xs text-slate-500">{m.timing}</td>
                    <td className="py-3.5 pr-3"><span className={`inline-flex rounded-full px-2.5 py-0.5 text-xs font-medium ${vegPill(m.veg)}`}>{m.veg}</span></td>
                    <td className="py-3.5 pr-3 font-semibold tabular-nums text-slate-700">{money(m.fee)}</td>
                    <td className="py-3.5 pr-3 text-ink-700">{m.inCharge}</td>
                    <td className="py-3.5 pr-3"><StatusPill on={m.status === "Active"} onClick={() => { const { id, ...data } = m; save(() => mealStore.update({ id, data: { ...data, status: data.status === "Active" ? "Inactive" : "Active" } }), "Meal plan updated"); }} /></td>
                    <td className="py-3.5 pr-1"><RowActions onEdit={() => setMealForm(m)} onDelete={() => save(() => mealStore.remove(m.id), "Meal plan removed")} /></td>
                  </tr>
                ))}
                {meals.length === 0 && <tr><td colSpan={7} className="py-8 text-center text-sm text-slate-400">{emptyNote(mealStore, "meal plans")}</td></tr>}
              </tbody>
            </table>
          </div>
        </Card>

        <Card>
          <SectionHead icon={<Users className="h-5 w-5" />} accent="bg-brand-50 text-brand-600" title="Wardens & Contacts" onAdd={() => setWardenForm("new")} addLabel="Add Warden" />
          <div className="overflow-x-auto">
            <table className="w-full min-w-[620px] text-sm">
              <thead><tr className="border-b border-slate-200 text-left">
                <th className={th}>Warden Name</th><th className={th}>Phone</th><th className={th}>Assigned Block</th><th className={th}>Role</th><th className={th}>Status</th><th className={`${th} text-right`}>Actions</th>
              </tr></thead>
              <tbody className="divide-y divide-slate-100">
                {wardens.map((w) => (
                  <tr key={w.id} className="hover:bg-slate-50/60">
                    <td className="py-3.5 pr-3 font-medium text-ink-800">{w.name}</td>
                    <td className="py-3.5 pr-3 text-ink-700">{w.phone}</td>
                    <td className="py-3.5 pr-3"><span className={`inline-flex rounded-full px-2.5 py-0.5 text-xs font-medium ${w.block.startsWith("Boys") ? "bg-blue-100 text-blue-700" : "bg-pink-100 text-pink-700"}`}>{w.block}</span></td>
                    <td className="py-3.5 pr-3 text-ink-700">{w.role}</td>
                    <td className="py-3.5 pr-3"><StatusPill on={w.status === "Active"} onClick={() => { const { id, ...data } = w; save(() => wardenStore.update({ id, data: { ...data, status: data.status === "Active" ? "Inactive" : "Active" } }), "Warden updated"); }} /></td>
                    <td className="py-3.5 pr-1"><RowActions onEdit={() => setWardenForm(w)} onDelete={() => save(() => wardenStore.remove(w.id), "Warden removed")} /></td>
                  </tr>
                ))}
                {wardens.length === 0 && <tr><td colSpan={6} className="py-8 text-center text-sm text-slate-400">{emptyNote(wardenStore, "wardens")}</td></tr>}
              </tbody>
            </table>
          </div>
        </Card>
      </div>

      {/* Policies + Occupancy */}
      <div className="mt-6 grid gap-6 xl:grid-cols-[minmax(0,1.3fr)_minmax(0,1fr)]">
        <Card>
          <div className="mb-4 flex items-center justify-between">
            <div className="flex items-center gap-2.5"><span className="grid h-9 w-9 place-items-center rounded-lg bg-brand-50 text-brand-600"><ClipboardList className="h-5 w-5" /></span><h2 className="font-semibold text-ink-900">Allocation & Policies</h2></div>
            <button data-feedback="off" onClick={() => setPolicyMgr(true)} className="inline-flex h-9 items-center gap-2 rounded-lg border border-slate-200 bg-white px-3 text-sm font-medium text-ink-700 transition hover:bg-slate-50"><Settings2 className="h-4 w-4" /> Manage Policies</button>
          </div>
          <div className="space-y-3">
            {policies.map((p) => (
              <div key={p.id} className="flex items-start gap-3">
                <span className="grid h-7 w-7 shrink-0 place-items-center rounded-lg bg-slate-100 text-slate-500"><ClipboardList className="h-4 w-4" /></span>
                <div className="min-w-0 flex-1">
                  <p className="text-sm font-medium text-slate-700">{p.label}</p>
                </div>
                <p className="max-w-[55%] text-right text-sm text-slate-500">{p.value}</p>
              </div>
            ))}
            {policies.length === 0 && <p className="py-6 text-center text-sm text-slate-400">{emptyNote(policyStore, "policies")}</p>}
          </div>
        </Card>

        <Card>
          <div className="mb-4 flex items-center gap-2.5"><span className="grid h-9 w-9 place-items-center rounded-lg bg-emerald-50 text-emerald-600"><LineChart className="h-5 w-5" /></span><h2 className="font-semibold text-ink-900">Occupancy Overview</h2></div>
          <div className="space-y-5">
            {blockRows.map((b) => {
              const pct = b.capacity ? Math.round((b.occupied / b.capacity) * 100) : 0;
              return (
                <div key={b.id}>
                  <div className="mb-1.5 flex items-center justify-between">
                    <div>
                      <p className="text-sm font-semibold text-ink-800">{b.name}</p>
                      <p className="text-xs text-slate-500">{b.occupied} / {b.capacity} beds occupied</p>
                    </div>
                    <span className="text-sm font-bold text-slate-700">{pct}%</span>
                  </div>
                  <div className="h-2.5 w-full overflow-hidden rounded-full bg-slate-100"><div className={`h-full rounded-full ${b.type === "Girls" ? "bg-pink-500" : "bg-brand-500"}`} style={{ width: `${pct}%` }} /></div>
                </div>
              );
            })}
          </div>
        </Card>
        {/* No Quick Actions card: Occupancy Report and Export Hostel Data moved to the top. */}
      </div>

      {blockForm && (
        <BlockModal
          initial={editingBlock}
          hostels={hostels.map((h) => h.name)}
          takenNames={blocks.filter((b) => b.id !== editingBlock?.id).map((b) => b.name)}
          onClose={() => setBlockForm(null)}
          onSave={(b) => { setBlockForm(null); save(() => editingBlock ? blockStore.update({ id: editingBlock.id, data: b }) : blockStore.create(b), editingBlock ? "Block updated" : "Block added"); }}
        />
      )}
      {hostelForm && (
        <HostelModal
          initial={editingHostel}
          takenHostels={hostels.filter((h) => h.id !== editingHostel?.id).map((h) => h.name)}
          takenBlocks={blocks.map((b) => b.name)}
          onClose={() => setHostelForm(null)}
          onSave={(h, newBlocks) => {
            setHostelForm(null);
            save(async () => {
              if (editingHostel) {
                await hostelStore.update({ id: editingHostel.id, data: h });
                // A renamed hostel takes its blocks with it.
                if (blockKey(editingHostel.name) !== blockKey(h.name)) {
                  for (const b of blocksOf(editingHostel.name)) { const { id, ...data } = b; await blockStore.update({ id, data: { ...data, hostel: h.name } }); }
                }
                return;
              }
              await hostelStore.create(h);
              for (const b of newBlocks) await blockStore.create(b);
            }, editingHostel ? "Hostel updated" : newBlocks.length ? `Hostel added with ${newBlocks.length} block${newBlocks.length === 1 ? "" : "s"}` : "Hostel added");
          }}
        />
      )}
      {roomForm && (
        <RoomTypeModal
          initial={editingRoom}
          taken={roomTypes.filter((t) => t.id !== editingRoom?.id)}
          onClose={() => setRoomForm(null)}
          onSave={(r) => { setRoomForm(null); save(() => editingRoom ? roomTypeStore.update({ id: editingRoom.id, data: r }) : roomTypeStore.create(r), editingRoom ? "Room type updated" : "Room type added"); }}
        />
      )}
      {mealForm && (
        <MealModal
          initial={editingMeal}
          onClose={() => setMealForm(null)}
          onSave={(m) => { setMealForm(null); save(() => editingMeal ? mealStore.update({ id: editingMeal.id, data: m }) : mealStore.create(m), editingMeal ? "Meal plan updated" : "Meal plan added"); }}
        />
      )}
      {wardenForm && (
        <WardenModal
          initial={editingWarden}
          blocks={blocks.map((b) => b.name)}
          onClose={() => setWardenForm(null)}
          onSave={(w) => { setWardenForm(null); save(() => editingWarden ? wardenStore.update({ id: editingWarden.id, data: w }) : wardenStore.create(w), editingWarden ? "Warden updated" : "Warden added"); }}
        />
      )}

      {policyMgr && (
        <InfoModal title="Allocation & Policies" subtitle="Manage hostel rules and their values." onClose={() => setPolicyMgr(false)}>
          <div className="px-6 py-5">
            <div className="mb-4 flex justify-end">
              <button data-feedback="off" onClick={() => setPolicyForm("new")} className="inline-flex h-9 items-center gap-1.5 rounded-lg bg-gradient-to-r from-accent-400 to-accent-500 px-3.5 text-sm font-semibold text-white transition hover:brightness-95"><Plus className="h-4 w-4" /> Add Policy</button>
            </div>
            <div className="space-y-2">
              {policies.map((p) => (
                <div key={p.id} className="flex items-start gap-3 rounded-xl border border-slate-100 p-3">
                  <span className="grid h-7 w-7 shrink-0 place-items-center rounded-lg bg-slate-100 text-slate-500"><ClipboardList className="h-4 w-4" /></span>
                  <div className="min-w-0 flex-1">
                    <p className="text-sm font-medium text-slate-700">{p.label}</p>
                    <p className="text-sm text-slate-500">{p.value}</p>
                  </div>
                  <RowActions onEdit={() => setPolicyForm(p)} onDelete={() => setPolicyDel(p)} />
                </div>
              ))}
              {policies.length === 0 && <p className="py-6 text-center text-sm text-slate-400">{emptyNote(policyStore, "policies")}</p>}
            </div>
            <div className="mt-5 flex justify-end border-t border-slate-100 pt-4">
              <button type="button" onClick={() => setPolicyMgr(false)} className="h-11 rounded-xl border border-slate-200 bg-white px-5 text-sm font-semibold text-slate-700 transition hover:bg-slate-50">Close</button>
            </div>
          </div>
        </InfoModal>
      )}

      {policyForm && (
        <FormModal
          title={editingPolicy ? "Edit Policy" : "Add Policy"}
          subtitle="A hostel rule and its value."
          fields={[
            { name: "label", label: "Policy", required: true, full: true, placeholder: "e.g. Curfew Time", defaultValue: editingPolicy?.label ?? "" },
            { name: "value", label: "Value / Rule", type: "textarea", required: true, placeholder: "e.g. 10:00 PM for all residents", defaultValue: editingPolicy?.value ?? "" },
          ]}
          submitLabel={editingPolicy ? "Save Changes" : "Add Policy"}
          onClose={() => setPolicyForm(null)}
          onSubmit={(v) => {
            const data = { label: v.label ?? "", value: v.value ?? "" };
            setPolicyForm(null);
            save(() => editingPolicy ? policyStore.update({ id: editingPolicy.id, data }) : policyStore.create(data), editingPolicy ? "Policy updated" : "Policy added");
          }}
        />
      )}

      {policyDel && (
        <ConfirmModal
          title="Remove Policy"
          message={<>Remove <strong>{policyDel.label}</strong>? This action cannot be undone.</>}
          confirmLabel="Remove"
          confirmIcon={<Trash2 className="h-4 w-4" />}
          tone="danger"
          onClose={() => setPolicyDel(null)}
          onConfirm={() => { const id = policyDel.id; setPolicyDel(null); save(() => policyStore.remove(id), "Policy removed"); }}
        />
      )}

      {qa === "report" && (
        <InfoModal title="Hostel Occupancy Report" subtitle={`${totalOccupied} of ${totalCapacity} beds occupied · ${occPct.toFixed(1)}% full`} onClose={() => setQa(null)}>
          <div className="px-6 py-5">
            <div className="overflow-x-auto">
              <table className="w-full min-w-[420px] text-sm">
                <thead><tr className="border-b border-slate-200 text-left">
                  <th className={th}>Block</th><th className={th}>Occupied</th><th className={th}>Vacant</th><th className={th}>Occupancy</th>
                </tr></thead>
                <tbody className="divide-y divide-slate-100">
                  {blockRows.map((b) => {
                    const pct = b.capacity ? Math.round((b.occupied / b.capacity) * 100) : 0;
                    return (
                      <tr key={b.id}>
                        <td className="py-3 pr-3 font-medium text-ink-800">{b.name}</td>
                        <td className="py-3 pr-3 text-ink-700">{b.occupied} / {b.capacity}</td>
                        <td className="py-3 pr-3 text-ink-700">{b.capacity - b.occupied}</td>
                        <td className="py-3 pr-3">
                          <div className="flex items-center gap-2">
                            <div className="h-1.5 w-24 overflow-hidden rounded-full bg-slate-100"><div className={`h-full rounded-full ${b.type === "Girls" ? "bg-pink-500" : "bg-brand-500"}`} style={{ width: `${pct}%` }} /></div>
                            <span className="text-xs font-medium text-ink-700">{pct}%</span>
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                  {blockRows.length === 0 && <tr><td colSpan={4} className="py-6 text-center text-sm text-slate-400">{emptyNote(blockStore, "blocks")}</td></tr>}
                </tbody>
              </table>
            </div>
            <div className="mt-5 flex justify-end gap-3 border-t border-slate-100 pt-4">
              <button type="button" onClick={exportHostel} className="inline-flex h-11 items-center gap-2 rounded-xl border border-slate-200 bg-white px-5 text-sm font-semibold text-slate-700 transition hover:bg-slate-50"><Download className="h-4 w-4" /> Export CSV</button>
              <button type="button" onClick={() => setQa(null)} className="h-11 rounded-xl bg-gradient-to-r from-accent-400 to-accent-500 px-5 text-sm font-semibold text-white transition hover:brightness-95">Close</button>
            </div>
          </div>
        </InfoModal>
      )}

      <Toast message={toast} />
    </>
  );
}

function SectionHead({ icon, accent, title, onAdd, addLabel }: { icon: React.ReactNode; accent: string; title: string; onAdd: () => void; addLabel: string }) {
  return (
    <div className="mb-4 flex items-center justify-between border-b border-slate-100 pb-3">
      <div className="flex items-center gap-2.5"><span className={`grid h-9 w-9 place-items-center rounded-lg ${accent}`}>{icon}</span><h2 className="font-semibold text-ink-900">{title}</h2></div>
      <button data-feedback="off" onClick={onAdd} className="inline-flex h-9 items-center gap-1.5 rounded-lg bg-gradient-to-r from-accent-400 to-accent-500 px-3.5 text-sm font-semibold text-white transition hover:brightness-95"><Plus className="h-4 w-4" /> {addLabel}</button>
    </div>
  );
}

function StatusPill({ on, onClick }: { on: boolean; onClick: () => void }) {
  return <button data-feedback="off" onClick={onClick} className={`inline-flex rounded-full px-2.5 py-0.5 text-xs font-medium ${on ? "bg-emerald-100 text-emerald-700" : "bg-slate-100 text-slate-500"}`}>{on ? "Active" : "Inactive"}</button>;
}

function RowActions({ onEdit, onDelete }: { onEdit: () => void; onDelete: () => void }) {
  return (
    <div className="flex items-center justify-end gap-1">
      <button data-feedback="off" onClick={onEdit} className={`${iconBtn} text-slate-400 hover:bg-slate-100 hover:text-brand-600`} title="Edit"><Pencil className="h-4 w-4" /></button>
      <button data-feedback="off" onClick={onDelete} className={`${iconBtn} text-rose-400 hover:bg-red-50 hover:text-red-600`} title="Remove"><Trash2 className="h-4 w-4" /></button>
    </div>
  );
}

/** A prompt or a short form: a small centred box. Everything else fills the area beside the sidebar. */
function ModalShell({ title, sub, onClose, onSubmit, children, cta, compact }: { title: string; sub: string; onClose: () => void; onSubmit: (e: React.FormEvent) => void; children: React.ReactNode; cta: string; compact?: boolean }) {
  return (
    <div className={compact ? "fixed inset-0 z-50 flex items-center justify-center p-4" : "fixed inset-0 top-[var(--top-h,0px)] left-[var(--nav-w,0px)] z-50 flex"} role="dialog" aria-modal="true">
      <div className="absolute inset-0 bg-slate-900/50 backdrop-blur-sm" onClick={onClose} />
      <form onSubmit={onSubmit} className={compact ? "relative z-10 w-full max-w-lg overflow-hidden rounded-2xl bg-white shadow-2xl" : "relative z-10 h-full w-full overflow-y-auto bg-white shadow-2xl"}>
        <div className="flex items-start justify-between border-b border-slate-100 px-6 py-5">
          <div><h2 className="text-lg font-bold text-ink-900">{title}</h2><p className="mt-0.5 text-sm text-slate-500">{sub}</p></div>
          <button type="button" onClick={onClose} className="grid h-9 w-9 place-items-center rounded-lg text-slate-400 transition hover:bg-slate-100 hover:text-slate-700"><X className="h-5 w-5" /></button>
        </div>
        <div className="space-y-4 px-6 py-5">{children}</div>
        <div className="flex items-center justify-end gap-3 border-t border-slate-100 px-6 py-4">
          <button type="button" onClick={onClose} className="h-11 rounded-xl border border-slate-200 bg-white px-5 text-sm font-semibold text-slate-700 transition hover:bg-slate-50">Cancel</button>
          <button type="submit" className="inline-flex h-11 items-center gap-2 rounded-xl bg-gradient-to-r from-accent-400 to-accent-500 px-5 text-sm font-semibold text-white transition hover:brightness-95"><Plus className="h-4 w-4" /> {cta}</button>
        </div>
      </form>
    </div>
  );
}

function Field({ label, children, req }: { label: string; children: React.ReactNode; req?: boolean }) {
  return <div><label className="mb-1.5 block text-xs font-medium text-slate-500">{label} {req && <span className="text-red-500">*</span>}</label>{children}</div>;
}

function BlockModal({ initial, hostels, takenNames, onClose, onSave }: { initial: Block | null; hostels: string[]; takenNames: string[]; onClose: () => void; onSave: (b: BlockData) => void }) {
  const [name, setName] = useState(initial?.name ?? ""); const [type, setType] = useState<BlockData["type"]>(initial?.type ?? "Boys");
  const [warden, setWarden] = useState(initial?.warden ?? ""); const [error, setError] = useState("");
  // The hostel it belongs to and its number of floors (sheet round 11, BUG-134 steps 2-3).
  const [hostel, setHostel] = useState(initial?.hostel ?? (initial ? "" : hostels[0] ?? "")); const [floors, setFloors] = useState(initial?.floors ? String(initial.floors) : "");
  const hostelChoices = [...new Set([...hostels, ...(initial?.hostel && !hostels.includes(initial.hostel) ? [initial.hostel] : [])])];
  return (
    <ModalShell title={initial ? "Edit Hostel Block" : "Add Hostel Block"} sub="A residential block. Its rooms, beds and residents are counted from Rooms & Beds, under the same block name." onClose={onClose} cta={initial ? "Save Changes" : "Add Block"} onSubmit={(e) => { e.preventDefault(); if (!name.trim()) return setError("Block name is required."); const why = initial && initial.name.trim() === name.trim() ? null : nameProblem(name, "Block name", 60); if (why) return setError(why); if (takenNames.some((t) => blockKey(t) === blockKey(name))) return setError(`There is already a block called ${name.trim()}.`); if (hostels.length && !hostel) return setError("Choose the hostel this block is in."); const f = floorsProblem(floors, !initial?.floors && !!initial); if (f) return setError(f); onSave({ name: name.trim(), type, warden: warden.trim() || "Unassigned", hostel: hostel || undefined, floors: Number(floors) || undefined, status: initial?.status ?? "Active" }); }}>
      <Field label="Block Name" req><input autoFocus value={name} onChange={(e) => { setName(e.target.value); setError(""); }} placeholder="e.g. Boys Block C" className={inp} /></Field>
      <div className="grid grid-cols-2 gap-4">
        <Field label="Hostel" req={hostels.length > 0}><select value={hostel} onChange={(e) => { setHostel(e.target.value); setError(""); }} className={inp}><option value="">{hostelChoices.length ? "Choose a hostel" : "No hostels added yet"}</option>{hostelChoices.map((h) => <option key={h}>{h}</option>)}</select></Field>
        <Field label="Number of Floors" req={!initial || !!initial.floors}><input value={floors} onChange={(e) => { setFloors(e.target.value.replace(/[^0-9]/g, "").slice(0, 2)); setError(""); }} inputMode="numeric" placeholder="3" className={inp} /></Field>
      </div>
      <div className="grid grid-cols-2 gap-4">
        <Field label="Type"><select value={type} onChange={(e) => setType(e.target.value as BlockData["type"])} className={inp}>{["Boys", "Girls", "Co-ed"].map((t) => <option key={t}>{t}</option>)}</select></Field>
        <Field label="Warden"><input value={warden} onChange={(e) => setWarden(e.target.value)} placeholder="e.g. Mr. Deshmukh" className={inp} /></Field>
      </div>
      <p className="text-xs text-slate-500">{floorsNote(floors)}</p>
      {error && <p className="text-sm font-medium text-red-600">{error}</p>}
    </ModalShell>
  );
}

/** A block has 1 to 50 floors. ``optional``: an old block saved without floors may stay so. */
function floorsProblem(v: string, optional: boolean): string | null {
  if (!v.trim()) return optional ? null : "Enter the number of floors (1 to 50).";
  const n = Number(v);
  return n >= 1 && n <= 50 ? null : "A block has 1 to 50 floors.";
}
/** What the floors count means for its rooms: G (ground), then 1, 2 ... (sheet round 11, BUG-134 step 3). */
function floorsNote(v: string): string {
  const n = Number(v) || 0;
  if (!n) return "Its rooms are then placed on one of its floors: G (ground), 1, 2 ...";
  return `Rooms in this block go on floor ${["G", ...Array.from({ length: n - 1 }, (_, i) => String(i + 1))].join(", ")}.`;
}

/**
 * A hostel (sheet round 11, BUG-134 step 1): its name, type and warden's details. A
 * new hostel also takes its blocks (step 2) and each block's floors (step 3): the
 * number of blocks, then each one's name and floors.
 */
function HostelModal({ initial, takenHostels, takenBlocks, onClose, onSave }: { initial: Hostel | null; takenHostels: string[]; takenBlocks: string[]; onClose: () => void; onSave: (h: HostelData, blocks: BlockData[]) => void }) {
  const [name, setName] = useState(initial?.name ?? ""); const [type, setType] = useState<HostelData["type"]>(initial?.type ?? "Boys");
  const [wardenName, setWardenName] = useState(initial?.wardenName ?? ""); const [wardenPhone, setWardenPhone] = useState(sanitizePhone(initial?.wardenPhone ?? ""));
  const [count, setCount] = useState(initial ? "0" : "1");
  const [rows, setRows] = useState<{ name: string; floors: string }[]>([{ name: "", floors: "" }]);
  const [error, setError] = useState("");
  const n = Math.min(20, Number(count) || 0);
  const shown = Array.from({ length: n }, (_, i) => rows[i] ?? { name: "", floors: "" });
  const setRow = (i: number, k: "name" | "floors", v: string) => { const next = [...shown]; next[i] = { name: shown[i]?.name ?? "", floors: shown[i]?.floors ?? "", [k]: v }; setRows(next); setError(""); };
  function submit(e: React.FormEvent) {
    e.preventDefault();
    if (!name.trim()) return setError("Hostel name is required.");
    const why = initial && initial.name.trim() === name.trim() ? null : nameProblem(name, "Hostel name", 60); if (why) return setError(why);
    if (takenHostels.some((t) => blockKey(t) === blockKey(name))) return setError(`There is already a hostel called ${name.trim()}.`);
    if (!wardenName.trim()) return setError("Warden name is required.");
    if (!wardenPhone) return setError("Warden mobile number is required.");
    if (!isIndianPhone(wardenPhone)) return setError("Enter a valid 10-digit mobile number starting with 6, 7, 8 or 9.");
    const seen = new Set(takenBlocks.map(blockKey));
    const made: BlockData[] = [];
    for (const [i, r] of shown.entries()) {
      const label = `Block ${i + 1}`;
      if (!r.name.trim()) return setError(`${label}: enter its name.`);
      const bad = nameProblem(r.name, "Block name", 60); if (bad) return setError(`${label}: ${bad}`);
      if (seen.has(blockKey(r.name))) return setError(`${label}: there is already a block called ${r.name.trim()}.`);
      seen.add(blockKey(r.name));
      const f = floorsProblem(r.floors, false); if (f) return setError(`${label}: ${f}`);
      made.push({ name: r.name.trim(), type: type, warden: wardenName.trim(), hostel: name.trim(), floors: Number(r.floors), status: "Active" });
    }
    onSave({ name: name.trim(), type, wardenName: wardenName.trim(), wardenPhone, status: initial?.status ?? "Active" }, made);
  }
  return (
    <ModalShell title={initial ? "Edit Hostel" : "Add Hostel"} sub={initial ? "The hostel's name, type and warden." : "The hostel's name, type and warden, then its blocks and the floors in each."} onClose={onClose} cta={initial ? "Save Changes" : "Add Hostel"} onSubmit={submit}>
      <div className="grid grid-cols-2 gap-4">
        <Field label="Hostel Name" req><input autoFocus value={name} maxLength={60} onChange={(e) => { setName(e.target.value); setError(""); }} placeholder="e.g. Ganga Boys Hostel" className={inp} /></Field>
        <Field label="Type" req><select value={type} onChange={(e) => setType(e.target.value as HostelData["type"])} className={inp}>{["Boys", "Girls", "Co-ed"].map((t) => <option key={t}>{t}</option>)}</select></Field>
      </div>
      <div className="grid grid-cols-2 gap-4">
        <Field label="Warden Name" req><input value={wardenName} maxLength={120} onChange={(e) => { setWardenName(e.target.value); setError(""); }} placeholder="e.g. Mr. Kulkarni" className={inp} /></Field>
        <Field label="Warden Mobile Number" req><PhoneInput value={wardenPhone} onChange={(v) => { setWardenPhone(v); setError(""); }} /></Field>
      </div>
      {!initial && (
        <div className="space-y-3 rounded-xl border border-slate-100 bg-slate-50/60 p-4" data-testid="hostel-blocks">
          <Field label="Number of Blocks"><input value={count} onChange={(e) => { setCount(e.target.value.replace(/[^0-9]/g, "").slice(0, 2)); setError(""); }} inputMode="numeric" placeholder="2" className={inp} /></Field>
          {shown.map((r, i) => (
            <div key={i} className="grid grid-cols-[minmax(0,1fr)_8rem] gap-3">
              <Field label={`Block ${i + 1} Name`} req><input value={r.name} maxLength={60} onChange={(e) => setRow(i, "name", e.target.value)} placeholder={`e.g. Block ${String.fromCharCode(65 + i)}`} className={inp} /></Field>
              <Field label="Floors" req><input value={r.floors} onChange={(e) => setRow(i, "floors", e.target.value.replace(/[^0-9]/g, "").slice(0, 2))} inputMode="numeric" placeholder="3" className={inp} /></Field>
            </div>
          ))}
          <p className="text-xs text-slate-500">{n ? "Each block's rooms go on its floors: G (ground), then 1, 2 ... More blocks can be added later under Hostel Blocks." : "No blocks now: add them later under Hostel Blocks."}</p>
        </div>
      )}
      {error && <p className="text-sm font-medium text-red-600">{error}</p>}
    </ModalShell>
  );
}

// A name may be set up once as AC and once as Non-AC (Standard AC, Standard Non-AC);
// Rooms & Beds then offers them as "Standard (AC)" and "Standard (Non-AC)", each with
// its own beds and fee. The same name and AC twice could not be told apart (sheet Pushkar BUG-168).
const roomTypeKey = (type: string, ac?: string) => `${type.split(/\s+/).filter(Boolean).join(" ").toLowerCase()}|${(ac ?? "").trim().toLowerCase()}`;

function RoomTypeModal({ initial, taken, onClose, onSave }: { initial: RoomType | null; taken: RoomType[]; onClose: () => void; onSave: (r: RoomTypeData) => void }) {
  const [type, setType] = useState(initial?.type ?? ""); const [beds, setBeds] = useState(initial ? String(initial.beds) : "");
  const [rooms, setRooms] = useState(initial?.rooms ? String(initial.rooms) : ""); const [ac, setAc] = useState<NonNullable<RoomTypeData["ac"]>>(initial?.ac ?? "Non-AC"); const [fee, setFee] = useState(initial ? String(initial.fee) : ""); const [deposit, setDeposit] = useState(initial ? String(initial.deposit) : ""); const [error, setError] = useState("");
  return (
    <ModalShell compact title={initial ? "Edit Room Type" : "Add Room Type"} sub="A new room category and its fees." onClose={onClose} cta={initial ? "Save Changes" : "Add Room Type"} onSubmit={(e) => { e.preventDefault(); if (!type.trim()) return setError("Room type is required."); /* Rooms & Beds offers these names as its Room type list (BUG-260): words, not "@@1". */ const why = initial && initial.type.trim() === type.trim() ? null : nameProblem(type, "Room type", 40); if (why) return setError(why); if (taken.some((t) => roomTypeKey(t.type, t.ac) === roomTypeKey(type, ac))) return setError(`There is already a ${type.trim()} ${ac} room type.`); const b = Number(beds); const f = Number(fee); if (!b || !f) return setError("Enter valid beds and fee."); if (b < 1 || b > 40) return setError("A room type has 1 to 40 beds."); const n = Number(rooms); if (!n || n < 1 || n > 1000) return setError("Enter the number of rooms of this type (1 to 1000)."); onSave({ type: type.trim(), beds: b, fee: f, deposit: Number(deposit) || 0, rooms: n, ac, status: initial?.status ?? "Active" }); }}>
      <Field label="Room Type" req><input autoFocus value={type} maxLength={40} onChange={(e) => { setType(e.target.value); setError(""); }} placeholder="e.g. Triple" className={inp} /></Field>
      <div className="grid grid-cols-3 gap-4">
        <Field label="Beds" req><input value={beds} onChange={(e) => { setBeds(e.target.value.replace(/[^0-9]/g, "")); setError(""); }} inputMode="numeric" placeholder="3" className={inp} /></Field>
        <Field label="Fee / Month (₹)" req><input value={fee} onChange={(e) => { setFee(e.target.value.replace(/[^0-9]/g, "")); setError(""); }} inputMode="numeric" placeholder="3500" className={inp} /></Field>
        <Field label="Deposit (₹)"><input value={deposit} onChange={(e) => setDeposit(e.target.value.replace(/[^0-9]/g, ""))} inputMode="numeric" placeholder="7000" className={inp} /></Field>
      </div>
      <div className="grid grid-cols-2 gap-4">
        <Field label="Number of Rooms" req><input value={rooms} onChange={(e) => { setRooms(e.target.value.replace(/[^0-9]/g, "").slice(0, 4)); setError(""); }} inputMode="numeric" placeholder="10" className={inp} /></Field>
        <Field label="AC / Non-AC" req><select value={ac} onChange={(e) => setAc(e.target.value as NonNullable<RoomTypeData["ac"]>)} className={inp}>{(["AC", "Non-AC"] as const).map((v) => <option key={v}>{v}</option>)}</select></Field>
      </div>
      {error && <p className="text-sm font-medium text-red-600">{error}</p>}
    </ModalShell>
  );
}

function MealModal({ initial, onClose, onSave }: { initial: MealPlan | null; onClose: () => void; onSave: (m: MealData) => void }) {
  const [name, setName] = useState(initial?.name ?? ""); const [timing, setTiming] = useState(initial?.timing ?? "Breakfast, Lunch, Evening Snack, Dinner"); const [veg, setVeg] = useState<MealData["veg"]>(initial?.veg ?? "Veg & Non-Veg"); const [fee, setFee] = useState(initial ? String(initial.fee) : ""); const [inCharge, setInCharge] = useState(initial?.inCharge ?? ""); const [error, setError] = useState("");
  return (
    <ModalShell title={initial ? "Edit Meal Plan" : "Add Meal Plan"} sub="A new mess meal plan." onClose={onClose} cta={initial ? "Save Changes" : "Add Meal Plan"} onSubmit={(e) => { e.preventDefault(); if (!name.trim()) return setError("Plan name is required."); const f = Number(fee); if (!f) return setError("Enter a valid fee."); onSave({ name: name.trim(), timing: timing.trim(), veg, fee: f, inCharge: inCharge.trim() || "—", status: initial?.status ?? "Active" }); }}>
      <Field label="Meal Plan Name" req><input autoFocus value={name} onChange={(e) => { setName(e.target.value); setError(""); }} placeholder="e.g. Premium Plan" className={inp} /></Field>
      <Field label="Mess Timing"><input value={timing} onChange={(e) => setTiming(e.target.value)} className={inp} /></Field>
      <div className="grid grid-cols-2 gap-4">
        <Field label="Veg / Non-Veg"><select value={veg} onChange={(e) => setVeg(e.target.value as MealData["veg"])} className={inp}>{["Veg & Non-Veg", "Veg Only", "Non-Veg Only"].map((v) => <option key={v}>{v}</option>)}</select></Field>
        <Field label="Monthly Fee (₹)" req><input value={fee} onChange={(e) => { setFee(e.target.value.replace(/[^0-9]/g, "")); setError(""); }} inputMode="numeric" placeholder="3500" className={inp} /></Field>
      </div>
      <Field label="Mess In-charge"><input value={inCharge} onChange={(e) => setInCharge(e.target.value)} placeholder="e.g. Mr. Ramesh Patil" className={inp} /></Field>
      {error && <p className="text-sm font-medium text-red-600">{error}</p>}
    </ModalShell>
  );
}

function WardenModal({ initial, blocks, onClose, onSave }: { initial: Warden | null; blocks: string[]; onClose: () => void; onSave: (w: WardenData) => void }) {
  const [name, setName] = useState(initial?.name ?? ""); const [phone, setPhone] = useState(sanitizePhone(initial?.phone ?? "")); const [block, setBlock] = useState(initial?.block ?? blocks[0] ?? ""); const [role, setRole] = useState<WardenData["role"]>(initial?.role ?? "Chief Warden"); const [error, setError] = useState("");
  return (
    <ModalShell compact title={initial ? "Edit Warden" : "Add Warden"} sub="A new hostel warden contact." onClose={onClose} cta={initial ? "Save Changes" : "Add Warden"} onSubmit={(e) => { e.preventDefault(); if (!name.trim()) return setError("Warden name is required."); /* Mandatory, 10 digits like every phone in the portal (sheet round 9, BUG-130). */ if (!phone) return setError("Mobile number is required."); if (!isIndianPhone(phone)) return setError("Enter a valid 10-digit mobile number starting with 6, 7, 8 or 9."); onSave({ name: name.trim(), phone, block: block || "—", role, status: initial?.status ?? "Active" }); }}>
      <Field label="Warden Name" req><input autoFocus value={name} onChange={(e) => { setName(e.target.value); setError(""); }} placeholder="e.g. Mr. Kulkarni" className={inp} /></Field>
      <div className="grid grid-cols-2 gap-4">
        <Field label="Mobile Number" req><PhoneInput value={phone} onChange={(v) => { setPhone(v); setError(""); }} /></Field>
        <Field label="Assigned Block"><select value={block} onChange={(e) => setBlock(e.target.value)} className={inp}>{blocks.length === 0 && <option value="">—</option>}{blocks.map((b) => <option key={b}>{b}</option>)}</select></Field>
      </div>
      <Field label="Role"><select value={role} onChange={(e) => setRole(e.target.value as WardenData["role"])} className={inp}>{["Chief Warden", "Assistant Warden"].map((r) => <option key={r}>{r}</option>)}</select></Field>
      {error && <p className="text-sm font-medium text-red-600">{error}</p>}
    </ModalShell>
  );
}
