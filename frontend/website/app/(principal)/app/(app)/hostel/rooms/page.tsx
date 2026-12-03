"use client";

import { Suspense, useEffect, useMemo, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api, type HostelResident, type HostelRoom, type HostelRoomInput, type StudentRecord } from "@skolar/api";
import { BedDouble, Pencil, Plus, Trash2, X } from "lucide-react";
import { FilterBar, FilterSelect, Pager } from "@skolar/ui";
import { Toast, useToast } from "@principal/components/actions";
import { distinctOptions, useClampedOffset } from "@principal/lib/ops-filters";
import { StudentPicker } from "@principal/components/StudentPicker";
import { useModuleRecords } from "@principal/lib/records";
import { findRoomType, roomTypeChoices, roomTypeOption, type SetupRoomTypeData } from "@principal/lib/hostel-room-types";
import Link from "@principal/link";
import { useSearchParams } from "@principal/navigation";
import { compareClasses } from "@principal/lib/class-order";
import { btnGhost, btnPrimary, errText, Failed, Field, fmtDay, Heading, inp, Loading, money, Panel, today } from "@principal/lib/ledger-ui";

/**
 * Rooms & Beds: every hostel room with its numbered beds and who sleeps in each. A student is given a bed (one at a
 * time), moved to another, or checked out with a reason; the monthly fee set here is what Hostel Fees bills.
 * A stay ends by itself with its session (that is its last day) once the session is over and the next has begun (BUG-132).
 */

/** Said on Give a bed and over the rooms: when a stay ends without anyone checking the student out. */
const SESSION_END_NOTE = "A stay ends on its own when its session closes and the next session has begun; its last day is the session's last day.";

const GENDER_LABEL = { any: "Any", boys: "Boys", girls: "Girls" } as const;
const blankRoom: HostelRoomInput = { block: "", room_no: "", floor: "", room_type: "", beds: 2, for_gender: "any", status: "active", notes: "" };

type Pick = { room: HostelRoom; bed: number };
const PER = 24;
const STATUS_LABEL: Record<string, string> = { active: "In use", maintenance: "Under maintenance", closed: "Closed" };

export default function HostelRoomsPage() {
  const qc = useQueryClient();
  const [toast, notify] = useToast();
  const q = useQuery({ queryKey: ["hostel", "rooms"], queryFn: api.hostelRooms });
  // Block -> Room: a room number means something only inside its block.
  const [block, setBlockRaw] = useState("");
  const [roomId, setRoomId] = useState("");
  const setBlock = (v: string) => { setBlockRaw(v); setRoomId(""); };
  const [gender, setGender] = useState("");
  const [status, setStatus] = useState("");
  const [vacancy, setVacancy] = useState("");
  const [editing, setEditing] = useState<HostelRoom | "new" | null>(null);
  const [placing, setPlacing] = useState<Pick | null>(null);
  const [resident, setResident] = useState<HostelResident | null>(null);
  // Hostel Registration's "Give a bed" (sheet round 11, BUG-134 steps 8-9): ?registration=<id>
  // picks a free bed for that student.
  const [regId, setRegId] = useState("");
  const regsQ = useQuery({ queryKey: ["hostel", "registrations", "applied"], queryFn: () => api.hostelRegistrations("applied"), enabled: !!regId });
  const forReg = regsQ.data?.items.find((g) => g.id === regId) ?? null;
  const refresh = (msg: string) => {
    qc.invalidateQueries({ queryKey: ["hostel"] });
    notify(msg);
  };

  const all = useMemo(() => q.data?.rooms ?? [], [q.data]);
  // Students already in a bed, kept out of Give-a-bed's student list.
  const housed = useMemo(() => new Set(all.flatMap((r) => r.bed_list.flatMap((b) => (b.resident ? [b.resident.student_id] : [])))), [all]);
  const rooms = all.filter((r) =>
    (!block || r.block === block)
    && (!roomId || r.id === roomId)
    && (!gender || r.for_gender === gender)
    && (!status || r.status === status)
    && (!vacancy || (vacancy === "free" ? r.free > 0 : vacancy === "full" ? r.free <= 0 : r.occupied === 0)));
  const blockOptions = (q.data?.blocks ?? []).map((b) => ({ value: b.block, label: `${b.block} (${b.free} free)` }));
  const roomOptions = all
    .filter((r) => r.block === block)
    .sort((a, b) => a.room_no.localeCompare(b.room_no, undefined, { numeric: true }))
    .map((r) => ({ value: r.id, label: `Room ${r.room_no} (${r.free} free)` }));
  const statusOptions = distinctOptions(all, (r) => r.status, { keep: status, label: (v) => STATUS_LABEL[v] ?? v });
  const activeFilters = [block, roomId, gender, status, vacancy].filter(Boolean).length;
  const clearFilters = () => { setBlock(""); setGender(""); setStatus(""); setVacancy(""); };
  const [offset, setOffset] = useClampedOffset(rooms.length, PER, [block, roomId, gender, status, vacancy].join("|"));
  const pageRooms = rooms.slice(offset, offset + PER);
  const t = q.data?.totals;
  // Stays ended with their session lately (BUG-132), with the day they ended, as a check-out shows it.
  const endedNow = q.data?.ended_by_session ?? [];
  const endedNames = endedNow.slice(0, 8).map((e) => e.name || "a student").join(", ") + (endedNow.length > 8 ? ` and ${endedNow.length - 8} more` : "");

  return (
    <div className="w-full space-y-5">
      <Heading
        title="Rooms & Beds"
        action={
          <button type="button" onClick={() => setEditing("new")} className={btnPrimary}>
            <Plus className="h-4 w-4" /> Add room
          </button>
        }
      />
      {t && (
        <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
          {[
            ["Rooms", t.rooms, "text-ink-900"],
            ["Beds", t.beds, "text-ink-900"],
            ["Occupied", t.occupied, "text-brand-700"],
            ["Free", t.free, "text-emerald-600"],
          ].map(([k, v, tone]) => (
            <div key={k as string} className="rounded-2xl border border-slate-100 bg-white p-4 shadow-sm">
              <p className="text-xs font-medium text-slate-500">{k}</p>
              <p className={`mt-1 text-xl font-bold ${tone}`}>{v}</p>
            </div>
          ))}
        </div>
      )}
      {endedNow.length > 0 && (
        <p className="rounded-xl border border-amber-100 bg-amber-50 px-4 py-3 text-sm text-amber-800" data-testid="hostel-ended-by-session">
          {endedNow.length} stay{endedNow.length === 1 ? "" : "s"} ended with the {endedNow[0]?.session} session (last day {fmtDay(endedNow[0]?.last_day ?? "")}), so {endedNow.length === 1 ? "that bed is" : "those beds are"} free again: {endedNames}.
        </p>
      )}
      <p className="text-xs text-slate-500" data-testid="hostel-session-end-note">{SESSION_END_NOTE}</p>
      <FilterBar active={activeFilters} onClear={clearFilters}>
        <FilterSelect label="Block" value={block} onChange={setBlock} options={blockOptions} allLabel="All blocks" loading={q.isLoading} />
        <FilterSelect label="Room" value={roomId} onChange={setRoomId} options={roomOptions} allLabel="All rooms" dependsOn={{ label: "Block", value: block }} />
        <FilterSelect label="For" value={gender} onChange={setGender} allLabel="Anyone" options={(Object.keys(GENDER_LABEL) as Array<keyof typeof GENDER_LABEL>).map((g) => ({ value: g, label: g === "any" ? "Any (mixed)" : GENDER_LABEL[g] }))} />
        <FilterSelect label="Status" value={status} onChange={setStatus} options={statusOptions} allLabel="Any status" />
        <FilterSelect label="Vacancy" value={vacancy} onChange={setVacancy} allLabel="Any" options={[{ value: "free", label: "Has a free bed" }, { value: "full", label: "Full" }, { value: "empty", label: "Empty" }]} />
      </FilterBar>
      <Suspense fallback={null}><RegistrationParam onPick={setRegId} /></Suspense>
      {forReg && (
        <p className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-brand-100 bg-brand-50/60 px-4 py-3 text-sm text-brand-800" data-testid="rooms-for-registration">
          <span>Choose a free bed for <strong>{forReg.name}</strong>{forReg.class_name ? ` (${forReg.class_name})` : ""}{forReg.room_type ? `, who asked for a ${forReg.room_type} room` : ""}{forReg.meal_plan ? ` and the ${forReg.meal_plan} meal plan` : ""}.</span>
          <button type="button" onClick={() => setRegId("")} className="text-sm font-semibold text-brand-700 hover:text-brand-800">Not now</button>
        </p>
      )}
      {q.isLoading ? <Loading /> : q.isError ? <Failed error={q.error} /> : rooms.length === 0 ? (
        <Panel>
          <p className="py-8 text-center text-sm text-slate-500">{q.data?.rooms.length ? "No rooms match." : "No rooms yet. Add the hostel's rooms to start giving out beds."}</p>
        </Panel>
      ) : (
        <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
          {pageRooms.map((r) => (
            <div key={r.id} className="rounded-2xl border border-slate-100 bg-white p-4 shadow-sm">
              <div className="flex items-start justify-between gap-2">
                <div>
                  <p className="text-xs font-medium text-slate-500">{r.block}{r.floor ? ` · floor ${r.floor}` : ""}</p>
                  <p className="text-lg font-bold text-ink-900">Room {r.room_no}</p>
                  <p className="text-xs text-slate-500">
                    {r.room_type ? `${r.room_type} · ` : ""}
                    {GENDER_LABEL[r.for_gender]} · {r.occupied}/{r.beds} occupied
                  </p>
                </div>
                <div className="flex items-center gap-1">
                  {r.status !== "active" && <span className="rounded-md bg-amber-50 px-2 py-0.5 text-xs font-medium capitalize text-amber-700">{r.status}</span>}
                  <button type="button" onClick={() => setEditing(r)} aria-label={`Edit room ${r.room_no}`} className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-100 hover:text-ink-800">
                    <Pencil className="h-4 w-4" />
                  </button>
                </div>
              </div>
              <ul className="mt-3 space-y-1.5">
                {r.bed_list.map((b) => (
                  <li key={b.bed_no}>
                    {b.resident ? (
                      <button type="button" onClick={() => setResident(b.resident)} className="flex w-full items-center gap-2 rounded-xl bg-brand-50/50 px-3 py-2 text-left text-sm hover:bg-brand-50">
                        <BedDouble className="h-4 w-4 shrink-0 text-brand-600" />
                        <span className="w-10 shrink-0 text-xs text-slate-500">Bed {b.bed_no}</span>
                        <span className="min-w-0 flex-1 truncate font-medium text-ink-900">{b.resident.name}</span>
                        <span className="shrink-0 text-xs text-slate-500">{b.resident.class_name ?? b.resident.admission_no}</span>
                      </button>
                    ) : (
                      <button type="button" disabled={r.status !== "active"} onClick={() => setPlacing({ room: r, bed: b.bed_no })} className="flex w-full items-center gap-2 rounded-xl border border-dashed border-slate-200 px-3 py-2 text-left text-sm text-slate-500 hover:border-emerald-300 hover:text-emerald-700 disabled:cursor-not-allowed disabled:hover:border-slate-200 disabled:hover:text-slate-500">
                        <BedDouble className="h-4 w-4 shrink-0" />
                        <span className="w-10 shrink-0 text-xs">Bed {b.bed_no}</span>
                        <span className="flex-1">{r.status === "active" ? "Free: give to a student" : "Not in use"}</span>
                      </button>
                    )}
                  </li>
                ))}
              </ul>
            </div>
          ))}
        </div>
      )}
      <Pager offset={offset} limit={PER} total={rooms.length} onOffset={setOffset} />
      {editing && <RoomForm room={editing === "new" ? null : editing} onClose={() => setEditing(null)} onDone={(m) => { setEditing(null); refresh(m); }} />}
      {placing && <Allocate pick={placing} housed={housed} preset={forReg?.student_id} onClose={() => setPlacing(null)} onDone={(m) => { setPlacing(null); setRegId(""); refresh(m); }} />}
      {resident && <ResidentPanel r={resident} rooms={q.data?.rooms ?? []} onClose={() => setResident(null)} onDone={(m) => { setResident(null); refresh(m); }} />}
      <Toast message={toast} />
    </div>
  );
}

/** Reads ?registration= (Hostel Registration's "Give a bed"); useSearchParams needs a Suspense boundary for the build. */
function RegistrationParam({ onPick }: { onPick: (id: string) => void }) {
  const id = useSearchParams().get("registration") ?? "";
  useEffect(() => { if (id) onPick(id); }, [id, onPick]);
  return null;
}

function Modal({ title, sub, onClose, children, compact }: { title: string; sub?: string; onClose: () => void; children: React.ReactNode; /** A prompt or a short form: a small centred box. Everything else fills the area beside the sidebar. */ compact?: boolean }) {
  return (
    <div className={compact ? "fixed inset-0 z-50 grid place-items-center bg-slate-900/40 p-4" : "fixed inset-0 top-[var(--top-h,0px)] left-[var(--nav-w,0px)] z-50 flex bg-slate-900/40"} role="dialog" aria-modal="true" aria-label={title}>
      <div className={`overflow-y-auto bg-white p-6 shadow-xl ${compact ? "max-h-[90vh] w-full max-w-lg rounded-2xl" : "h-full w-full"}`}>
        <div className="flex items-start justify-between gap-3">
          <div>
            <h2 className="text-lg font-bold text-ink-900">{title}</h2>
            {sub && <p className="mt-1 text-sm text-slate-500">{sub}</p>}
          </div>
          <button type="button" onClick={onClose} aria-label="Close" className="rounded-lg p-1 text-slate-400 hover:bg-slate-100">
            <X className="h-5 w-5" />
          </button>
        </div>
        {children}
      </div>
    </div>
  );
}

/**
 * What Hostel Setup holds, for these forms to offer: block names, room types (with
 * their beds and fee) and meal plans (with their fee). The forms used to be free
 * text, so a set-up type had to be retyped and its fee looked up by hand.
 */
function useHostelSetup() {
  const active = (d: { status?: unknown }) => d.status !== "Inactive";
  const blocks = useModuleRecords<{ name?: string; status?: string }>("hostel-block");
  const types = useModuleRecords<SetupRoomTypeData>("hostel-room-type");
  const meals = useModuleRecords<{ name?: string; fee?: number; status?: string }>("hostel-meal");
  return {
    blocks: blocks.rows.map((r) => r.data).filter(active).map((d) => String(d.name ?? "").trim()).filter(Boolean),
    // Each block's hostel and floors (sheet round 11, BUG-134 steps 1-3), by block name.
    blockInfo: blocks.rows.map((r) => r.data as { name?: string; hostel?: string; floors?: number; status?: string }).filter(active)
      .map((d) => ({ name: String(d.name ?? "").trim(), hostel: String(d.hostel ?? "").trim(), floors: Number(d.floors) || 0 })).filter((d) => d.name),
    // Each picked by its label: a name set up as both AC and Non-AC is two types,
    // "Standard (AC)" and "Standard (Non-AC)", each with its own beds and fee (sheet Pushkar BUG-168).
    roomTypes: roomTypeChoices(types.rows.map((r) => r.data)),
    meals: meals.rows.map((r) => r.data).filter(active).filter((d) => String(d.name ?? "").trim())
      .map((d) => ({ name: String(d.name).trim(), fee: Number(d.fee) || 0 })),
    loading: blocks.isLoading || types.isLoading || meals.isLoading,
  };
}
const sameName = (a?: string | null, b?: string | null) => (a ?? "").trim().toLowerCase() === (b ?? "").trim().toLowerCase();
/** A block of n floors: G (ground), then 1 .. n-1, as the API checks (app/hostel_flow.floor_choices). */
const floorChoices = (n: number) => (n > 0 ? ["G", ...Array.from({ length: n - 1 }, (_, i) => String(i + 1))] : []);

function RoomForm({ room, onClose, onDone }: { room: HostelRoom | null; onClose: () => void; onDone: (m: string) => void }) {
  const [f, setF] = useState<HostelRoomInput>(room ? { block: room.block, room_no: room.room_no, floor: room.floor ?? "", room_type: room.room_type ?? "", beds: room.beds, for_gender: room.for_gender, status: room.status, notes: room.notes ?? "" } : blankRoom);
  const [err, setErr] = useState("");
  const save = useMutation({
    mutationFn: () => (room ? api.updateHostelRoom(room.id, f) : api.createHostelRoom(f)),
    onSuccess: () => onDone(room ? `Room ${f.room_no} saved` : `Room ${f.room_no} added`),
    onError: (e) => setErr(errText(e, "Could not save the room")),
  });
  // Rooms could not be removed (BUG-262). One with residents, now or before, is
  // kept by the API and the message says to close it instead.
  const [confirmDel, setConfirmDel] = useState(false);
  const del = useMutation({
    mutationFn: () => api.deleteHostelRoom(room!.id),
    onSuccess: () => onDone(`Room ${room!.room_no} removed`),
    onError: (e) => { setConfirmDel(false); setErr(errText(e, "Could not remove the room")); },
  });
  const set = (k: keyof HostelRoomInput) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>) => setF({ ...f, [k]: k === "beds" ? Number(e.target.value) : e.target.value });
  const setup = useHostelSetup();
  // A room takes its bed count from the Setup room type chosen for it: the AC or
  // Non-AC one picked, not the first of that name (sheet Pushkar BUG-168). A room
  // with students in it keeps its beds; the count stays editable either way.
  const setType = (e: React.ChangeEvent<HTMLSelectElement>) => {
    const t = setup.roomTypes.find((x) => x.label === e.target.value);
    setF({ ...f, room_type: e.target.value, ...((!room || room.occupied === 0) && t?.beds ? { beds: t.beds } : {}) });
  };
  // Blocks and room types come from Hostel Setup, as lists (BUG-260); a room
  // already on a value Setup no longer has keeps it.
  const blockChoices = [...new Set([...setup.blocks, ...(room?.block && !setup.blocks.some((b) => sameName(b, room.block)) ? [room.block] : [])])];
  const typeChoices = [...setup.roomTypes.map((t) => t.label), ...(room?.room_type && !setup.roomTypes.some((t) => sameName(t.label, room.room_type)) ? [room.room_type] : [])];
  // What the API refuses, said before Save (BUG-261); an edit is checked on what it changes.
  const moved = (k: "block" | "room_no" | "floor" | "room_type") => !room || (f[k] ?? "").trim().toLowerCase() !== String(room[k] ?? "").trim().toLowerCase();
  // The room type is one of Hostel Setup's, never typed (BUG-260): a room needs
  // one, and with none set up yet the form says where to add them. A room
  // already on a type Setup no longer holds keeps it until it is changed.
  const rtype = (f.room_type ?? "").trim();
  const typeProblem =
    !moved("room_type") ? ""
    : setup.loading ? "Loading Hostel Setup…"
    : setup.roomTypes.length === 0 ? "Add the hostel's room types in Hostel Setup first, then pick one here."
    : !rtype ? "Choose the room type, from Hostel Setup."
    : !setup.roomTypes.some((t) => sameName(t.label, rtype)) ? `${rtype} is not a room type in Hostel Setup.`
    : "";
  const floor = (f.floor ?? "").trim();
  // A block with its floors in Hostel Setup puts its rooms on one of them (sheet round 11, BUG-134 steps 3, 6).
  const blockInfo = setup.blockInfo.find((b) => sameName(b.name, f.block));
  const floorList = floorChoices(blockInfo?.floors ?? 0);
  const floorProblem = floorList.length && (moved("floor") || moved("block")) && !floorList.some((x) => sameName(x, floor) || (x === "G" && /^(0|ground)$/i.test(floor)))
    ? `Choose the floor: ${f.block.trim()} has ${floorList.length} floor${floorList.length === 1 ? "" : "s"} (${floorList.join(", ")}).` : "";
  const problem =
    !f.block.trim() ? "Choose the block."
    : !f.room_no.trim() ? "Enter the room number."
    : moved("room_no") && !/^[A-Za-z0-9][A-Za-z0-9 /-]{0,19}$/.test(f.room_no.trim()) ? "A room number is letters and digits, like 101 or A-12."
    : moved("floor") && floor && !(/^(-?\d{1,3}|G|LG|UG|B\d?|ground|basement)$/i.test(floor) && (!/^-?\d+$/.test(floor) || (Number(floor) >= -5 && Number(floor) <= 200))) ? "A floor is a number, like 0 or 2, or G for ground."
    : floorProblem ? floorProblem
    : typeProblem ? typeProblem
    : !(f.beds >= 1 && f.beds <= 40) ? "A room has 1 to 40 beds."
    : "";
  return (
    <Modal title={room ? `Room ${room.room_no}` : "Add a room"} onClose={onClose}>
      <div className="mt-4 grid gap-3 sm:grid-cols-2">
        <Field label="Block / building" hint={blockChoices.length ? undefined : "Add the hostel's blocks in Hostel Setup first"}>
          <select value={f.block} onChange={set("block")} className={inp}>
            <option value="">{blockChoices.length ? "Choose a block" : "No blocks in Hostel Setup"}</option>
            {blockChoices.map((b) => <option key={b} value={b}>{b}</option>)}
          </select>
        </Field>
        <Field label="Room number">
          <input value={f.room_no} onChange={set("room_no")} maxLength={20} placeholder="e.g. 101" className={inp} />
        </Field>
        {floorList.length ? (
          <Field label="Floor" hint={`${blockInfo?.hostel ? `${blockInfo.hostel} · ` : ""}${f.block.trim()} has ${floorList.length} floor${floorList.length === 1 ? "" : "s"}, from Hostel Setup`}>
            <select value={floorList.find((x) => sameName(x, floor) || (x === "G" && /^(0|ground)$/i.test(floor))) ?? (floor && !moved("floor") ? floor : "")} onChange={set("floor")} className={inp} data-testid="room-floor">
              <option value="">Choose a floor</option>
              {!moved("floor") && floor && !floorList.some((x) => sameName(x, floor)) && <option value={floor}>{floor}</option>}
              {floorList.map((x) => <option key={x} value={x}>{x === "G" ? "G (ground)" : `Floor ${x}`}</option>)}
            </select>
          </Field>
        ) : (
          <Field label="Floor" hint="A number, or G for ground">
            <input value={f.floor ?? ""} onChange={set("floor")} maxLength={8} placeholder="e.g. 1" className={inp} />
          </Field>
        )}
        <Field label="Room type" hint={setup.roomTypes.length || setup.loading ? "From Hostel Setup" : "No room types in Hostel Setup yet"}>
          <select value={f.room_type ?? ""} onChange={setType} className={inp} aria-required="true">
            <option value="">{setup.roomTypes.length ? "Choose a room type" : "No room types in Hostel Setup"}</option>
            {typeChoices.map((t) => {
              const s = setup.roomTypes.find((x) => sameName(x.label, t));
              return <option key={t} value={t}>{s ? roomTypeOption(s, money) : t}</option>;
            })}
          </select>
        </Field>
        <Field label="Beds">
          <input type="number" min={1} max={40} value={f.beds} onChange={set("beds")} className={inp} />
        </Field>
        <Field label="For">
          <select value={f.for_gender} onChange={set("for_gender")} className={inp}>
            <option value="any">Anyone</option>
            <option value="boys">Boys</option>
            <option value="girls">Girls</option>
          </select>
        </Field>
        <Field label="Status">
          <select value={f.status} onChange={set("status")} className={inp}>
            <option value="active">In use</option>
            <option value="maintenance">Under maintenance</option>
            <option value="closed">Closed</option>
          </select>
        </Field>
        <Field label="Notes">
          <input value={f.notes ?? ""} onChange={set("notes")} maxLength={500} className={inp} />
        </Field>
      </div>
      {(err || problem) && <p className={`mt-3 text-sm ${err ? "text-rose-600" : "text-slate-500"}`}>{err || problem}</p>}
      {(!setup.loading && (setup.roomTypes.length === 0 || setup.blocks.length === 0)) && (
        <p className="mt-2 text-sm text-slate-500">
          Blocks and room types are kept in <Link href="/setup/hostel" className="font-semibold text-brand-600 hover:text-brand-700">Hostel Setup</Link>; add them there and they appear here.
        </p>
      )}
      <div className="mt-6 flex flex-wrap items-center justify-between gap-2">
        {room ? (
          confirmDel ? (
            <span className="flex flex-wrap items-center gap-2 text-sm text-rose-700">
              Remove room {room.room_no}?
              <button type="button" disabled={del.isPending} onClick={() => del.mutate()} className="inline-flex h-9 items-center rounded-lg bg-rose-600 px-3 text-sm font-semibold text-white hover:bg-rose-700 disabled:opacity-50">Remove</button>
              <button type="button" onClick={() => setConfirmDel(false)} className="text-sm font-semibold text-slate-500 hover:text-ink-800">Keep</button>
            </span>
          ) : (
            <button type="button" onClick={() => setConfirmDel(true)} className="inline-flex items-center gap-1.5 text-sm font-semibold text-rose-600 hover:text-rose-700"><Trash2 className="h-4 w-4" /> Remove room</button>
          )
        ) : <span />}
        <div className="flex gap-2">
          <button type="button" onClick={onClose} className={btnGhost}>Cancel</button>
          <button type="button" disabled={save.isPending || !!problem} onClick={() => save.mutate()} className={btnPrimary}>Save</button>
        </div>
      </div>
    </Modal>
  );
}

function Allocate({ pick, housed, preset, onClose, onDone }: { pick: Pick; housed: Set<string>; /** A registered student to give the bed to (BUG-134 step 9). */ preset?: string; onClose: () => void; onDone: (m: string) => void }) {
  const [student, setStudent] = useState<StudentRecord | null>(null);
  const [err, setErr] = useState("");
  const setup = useHostelSetup();
  const presetQ = useQuery({ queryKey: ["student", preset], queryFn: () => api.student(preset!), enabled: !!preset });
  useEffect(() => { if (presetQ.data) setStudent(presetQ.data); }, [presetQ.data]);
  // The student's hostel registration, if any (BUG-134 step 8): its meal plan is the default here.
  const regsQ = useQuery({ queryKey: ["hostel", "registrations", "applied"], queryFn: () => api.hostelRegistrations("applied") });
  const reg = regsQ.data?.items.find((g) => g.student_id === student?.id) ?? null;

  // Class -> Student lists (sheet round 9, BUG-131): the search box was the only
  // way in, and it shows nothing until a name is typed. Students who already
  // have a bed, or who the room's Boys / Girls rule would refuse, are left out.
  const [classId, setClassId] = useState("");
  const yearsQ = useQuery({ queryKey: ["academic-years"], queryFn: () => api.academicYears() });
  const classesQ = useQuery({ queryKey: ["classes"], queryFn: () => api.classes() });
  const sectionsQ = useQuery({ queryKey: ["sections"], queryFn: () => api.sections() });
  const sectionIds = (sectionsQ.data?.items ?? []).filter((s) => s.class_id === classId).map((s) => s.id);
  const classStudentsQ = useQuery({
    queryKey: ["students-in-class", classId, sectionIds.join(",")],
    queryFn: () => api.studentsInSections(sectionIds),
    enabled: !!classId && sectionIds.length > 0,
  });
  const fits = (st: StudentRecord) => {
    const g = (st.gender ?? "").trim().toLowerCase();
    return !(pick.room.for_gender === "boys" && g.startsWith("f")) && !(pick.room.for_gender === "girls" && g.startsWith("m"));
  };
  const classStudents = (classStudentsQ.data ?? [])
    .filter((st) => st.status === "active" && !housed.has(st.id) && fits(st))
    .sort((x, y) => `${x.first_name} ${x.last_name ?? ""}`.localeCompare(`${y.first_name} ${y.last_name ?? ""}`));

  // Session (sheet round 9, BUG-132): the stay belongs to one session, so From
  // starts on the session's first day (today, once it has begun) and cannot
  // fall outside it.
  const years = yearsQ.data?.items ?? [];
  const [yearPicked, setYearPicked] = useState("");
  const yearId = yearPicked || years.find((y) => y.is_current)?.id || "";
  const year = years.find((y) => y.id === yearId);
  const allClasses = classesQ.data?.items ?? [];
  const ofYear = allClasses.filter((c) => c.academic_year_id === yearId);
  // A school whose classes carry no session still gets its classes listed.
  const classes = (yearId && ofYear.length ? ofYear : allClasses).slice().sort(compareClasses);
  const sessionFrom = (y: typeof year) => {
    const t = today();
    if (!y?.start_date) return t;
    if (t < y.start_date) return y.start_date;
    return y.end_date && t > y.end_date ? y.start_date : t;
  };
  const [fromPicked, setFromPicked] = useState<string | null>(null);
  const from = fromPicked ?? sessionFrom(year);
  // A session that is over, with a later one begun, has had its stays ended (BUG-132):
  // a bed given in it would end at once, so the server refuses it and so does the form.
  const yearClosed = !!(year?.start_date && year.end_date && year.end_date < today()
    && years.some((y) => !!y.start_date && y.start_date > year.start_date! && y.start_date <= today()));
  const fromProblem = yearClosed
    ? `The ${year!.name} session is over and the next one has begun, so its stays have ended. Choose a session that has not ended.`
    : year && ((year.start_date && from < year.start_date) || (year.end_date && from > year.end_date))
      ? `From must fall inside the ${year.name} session.` : "";

  // Charges (sheet round 9, BUG-133): the room's own fee from its Hostel Setup
  // type plus the mess fee of the meal plan, added up into the monthly fee.
  // Only the meal fee was offered before, and the total was typed by hand.
  // Sheet round 11, BUG-133: the standard room charge is the room type's. A room whose
  // type Hostel Setup does not hold (or no longer holds active) is charged as a type picked here.
  // A room saved as "Standard" before Setup held Standard as both AC and Non-AC is
  // told apart by its beds, else charged as a type picked here (sheet Pushkar BUG-168).
  const ownType = findRoomType(setup.roomTypes, pick.room.room_type, pick.room.beds);
  const [chargeAs, setChargeAs] = useState("");
  const typeFee = ownType ?? setup.roomTypes.find((t) => t.label === chargeAs);
  const [mealPicked, setMeal] = useState<string | null>(null);
  const regMeal = setup.meals.find((m) => sameName(m.name, reg?.meal_plan));
  const meal = mealPicked ?? regMeal?.name ?? "";
  const mealFee = setup.meals.find((m) => sameName(m.name, meal));
  const [roomCharge, setRoomCharge] = useState<string | null>(null);
  const [messCharge, setMessCharge] = useState<string | null>(null);
  const roomAmt = roomCharge ?? (typeFee ? String(typeFee.fee) : "");
  const messAmt = messCharge ?? (mealFee ? String(mealFee.fee) : "");
  const total = (Number(roomAmt) || 0) + (Number(messAmt) || 0);

  const save = useMutation({
    // The two charges go with their total; the server checks room + mess = monthly fee (BUG-133).
    mutationFn: () => api.allocateHostelBed({ student_id: student!.id, room_id: pick.room.id, bed_no: pick.bed, from_date: from, meal_plan: meal.trim() || null, monthly_fee: total, room_fee: Number(roomAmt) || 0, mess_fee: Number(messAmt) || 0 }),
    onSuccess: (a) => onDone(`${a.name} is in ${a.block} room ${a.room_no}, bed ${a.bed_no}`),
    onError: (e) => setErr(errText(e, "Could not give the bed")),
  });
  const money0 = (n: number) => `₹${n.toLocaleString("en-IN")}`;
  return (
    <Modal compact title={`Room ${pick.room.room_no}, bed ${pick.bed}`} sub={`${pick.room.block} · ${GENDER_LABEL[pick.room.for_gender]}`} onClose={onClose}>
      <div className="mt-4 space-y-3">
        <Field label="Session">
          <select value={yearId} onChange={(e) => { setYearPicked(e.target.value); setFromPicked(null); setClassId(""); setStudent(null); }} className={inp} data-testid="alloc-session">
            {!yearId && <option value="">{yearsQ.isLoading ? "Loading sessions…" : "Choose a session"}</option>}
            {years.map((y) => <option key={y.id} value={y.id}>{y.is_current ? `${y.name} (current)` : y.name}</option>)}
          </select>
        </Field>
        {student ? (
          <Field label="Student" hint={reg ? `Registered for the hostel${reg.room_type ? `, asked for ${reg.room_type}` : ""}${reg.meal_plan ? `, ${reg.meal_plan}` : ""}` : undefined}>
            <StudentPicker value={student} onChange={setStudent} />
          </Field>
        ) : (
          <>
            <div className="grid gap-3 sm:grid-cols-2">
              <Field label="Class">
                <select value={classId} onChange={(e) => setClassId(e.target.value)} className={inp} data-testid="alloc-class">
                  <option value="">{classesQ.isLoading ? "Loading classes…" : "Choose a class"}</option>
                  {classes.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
                </select>
              </Field>
              <Field label="Student">
                <select value="" disabled={!classId} onChange={(e) => setStudent(classStudents.find((st) => st.id === e.target.value) ?? null)} className={`${inp} disabled:bg-slate-50 disabled:text-slate-400`} data-testid="alloc-student">
                  <option value="">{!classId ? "Choose a class first" : classStudentsQ.isLoading ? "Loading students…" : classStudents.length ? "Choose a student" : "No student without a bed here"}</option>
                  {classStudents.map((st) => <option key={st.id} value={st.id}>{`${st.first_name} ${st.last_name ?? ""}`.trim()}{st.roll_no ? ` · Roll ${st.roll_no}` : ""} · {st.admission_no}</option>)}
                </select>
              </Field>
            </div>
            <Field label="Or find by name">
              <StudentPicker value={student} onChange={setStudent} />
            </Field>
          </>
        )}
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label="From" hint={year?.start_date && year?.end_date ? `${fmtDay(year.start_date)} to ${fmtDay(year.end_date)}` : undefined}>
            <input type="date" value={from} min={year?.start_date ?? undefined} max={year?.end_date ?? undefined} onChange={(e) => setFromPicked(e.target.value)} className={inp} />
          </Field>
          <Field label="Meal plan" hint={setup.meals.length || setup.loading ? undefined : "No meal plans in Hostel Setup"}>
            <select value={meal} onChange={(e) => { setMeal(e.target.value); setMessCharge(null); }} className={inp} data-testid="alloc-meal">
              <option value="">No mess</option>
              {setup.meals.map((m) => <option key={m.name} value={m.name}>{`${m.name} · ${money0(m.fee)}/month`}</option>)}
            </select>
          </Field>
        </div>
        <div className="rounded-xl border border-slate-100 bg-slate-50/60 p-3" data-testid="alloc-charges">
          {!ownType && !setup.loading && (
            <Field label="Charge as room type" hint={!pick.room.room_type ? "This room has no room type" : setup.roomTypes.some((t) => sameName(t.name, pick.room.room_type)) ? `Hostel Setup has ${pick.room.room_type} as both AC and Non-AC` : `${pick.room.room_type} is not an active room type in Hostel Setup`}>
              <select value={chargeAs} onChange={(e) => { setChargeAs(e.target.value); setRoomCharge(null); }} className={`${inp} mb-3`} data-testid="alloc-charge-as">
                <option value="">{setup.roomTypes.length ? "Choose the room type to charge" : "No room types in Hostel Setup"}</option>
                {setup.roomTypes.map((t) => <option key={t.label} value={t.label}>{`${t.label} · ${money0(t.fee)}/month`}</option>)}
              </select>
            </Field>
          )}
          <div className="grid gap-3 sm:grid-cols-3">
            <Field label="Room charge (₹)" hint={typeFee ? `Standard charge, ${typeFee.label}` : pick.room.room_type ? "Type not in Hostel Setup" : "Room has no type"}>
              <input type="number" min={0} value={roomAmt} onChange={(e) => setRoomCharge(e.target.value)} className={inp} />
            </Field>
            <Field label="Mess charge (₹)" hint={mealFee ? `${mealFee.name}, Hostel Setup` : meal ? undefined : "No mess plan"}>
              <input type="number" min={0} value={messAmt} disabled={!meal} onChange={(e) => setMessCharge(e.target.value)} className={`${inp} disabled:bg-slate-50 disabled:text-slate-400`} />
            </Field>
            <div>
              <span className="mb-1.5 block text-sm font-semibold text-slate-700">Monthly fee</span>
              <p className="flex h-11 items-center text-lg font-bold text-ink-900" data-testid="alloc-total">{money0(total)}</p>
            </div>
          </div>
          <p className="mt-2 text-xs text-slate-500">Room {money0(Number(roomAmt) || 0)} + mess {money0(Number(messAmt) || 0)} = {money0(total)} a month. Hostel Fees bills this each month, for the days the student is here.</p>
        </div>
        <p className="text-xs text-slate-500" data-testid="alloc-session-end">
          {year?.end_date && !yearClosed ? `This stay ends on its own with the ${year.name} session (last day ${fmtDay(year.end_date)}), once the next session has begun.` : SESSION_END_NOTE}
        </p>
      </div>
      {(err || fromProblem) && <p className="mt-3 text-sm text-rose-600">{err || fromProblem}</p>}
      <div className="mt-6 flex justify-end gap-2">
        <button type="button" onClick={onClose} className={btnGhost}>Cancel</button>
        <button type="button" disabled={save.isPending || !student || !!fromProblem} onClick={() => save.mutate()} className={btnPrimary}>Give the bed</button>
      </div>
    </Modal>
  );
}

function ResidentPanel({ r, rooms, onClose, onDone }: { r: HostelResident; rooms: HostelRoom[]; onClose: () => void; onDone: (m: string) => void }) {
  const [mode, setMode] = useState<"view" | "shift" | "vacate">("view");
  const [target, setTarget] = useState("");
  // A transfer's charges (sheet round 11, BUG-134 step 13): the new room's standard charge,
  // and the mess charge, both editable; the monthly fee is their sum, as on Give a bed.
  const setup = useHostelSetup();
  const targetRoom = rooms.find((room) => room.id === target.split(":")[0]);
  const targetType = findRoomType(setup.roomTypes, targetRoom?.room_type, targetRoom?.beds);
  const [newRoom, setNewRoom] = useState<string | null>(null);
  const [newMess, setNewMess] = useState<string | null>(null);
  const curMess = r.mess_fee ?? (r.room_fee == null ? null : 0);
  const roomAmt = newRoom ?? (targetType ? String(targetType.fee) : r.room_fee != null ? String(r.room_fee) : "");
  const messAmt = newMess ?? (curMess != null ? String(curMess) : "");
  const moveTotal = (Number(roomAmt) || 0) + (Number(messAmt) || 0);
  const chargesReady = roomAmt !== "" && messAmt !== "";
  const [on, setOn] = useState(today());
  const [reason, setReason] = useState("");
  const [err, setErr] = useState("");
  const beds = rooms.flatMap((room) => (room.status === "active" ? room.bed_list.filter((b) => !b.resident).map((b) => ({ room, bed: b.bed_no })) : []));
  const go = useMutation({
    mutationFn: async () => {
      if (mode === "shift") {
        const [roomId = "", bed] = target.split(":");
        const a = await api.shiftHostelBed(r.allocation_id, { room_id: roomId, bed_no: Number(bed), on_date: on, room_fee: Number(roomAmt) || 0, mess_fee: Number(messAmt) || 0 });
        return `${r.name} moved to ${a.block} room ${a.room_no}, bed ${a.bed_no}`;
      }
      await api.vacateHostelBed(r.allocation_id, { reason: reason.trim(), to_date: on });
      return `${r.name} checked out of the hostel`;
    },
    onSuccess: onDone,
    onError: (e) => setErr(errText(e, "Could not save")),
  });
  return (
    <Modal compact title={r.name} sub={`${r.admission_no ?? ""}${r.class_name ? ` · ${r.class_name}` : ""}`} onClose={onClose}>
      <dl className="mt-4 grid grid-cols-2 gap-3 text-sm">
        {[
          ["Room", `${r.block} ${r.room_no}, bed ${r.bed_no}`],
          ["Since", fmtDay(r.from_date)],
          ["Meal plan", r.meal_plan || "—"],
          // The fee's two parts (BUG-133); a stay given before they were kept apart has only the total.
          ["Room charge", r.room_fee != null ? money(r.room_fee) : "Not recorded apart"],
          ["Mess charge", r.mess_fee != null ? money(r.mess_fee) : "Not recorded apart"],
          ["Monthly fee", r.room_fee != null || r.mess_fee != null ? `${money(r.monthly_fee)} (room + mess)` : money(r.monthly_fee)],
        ].map(([k, v]) => (
          <div key={k}>
            <dt className="text-xs text-slate-500">{k}</dt>
            <dd className="font-medium text-ink-900">{v}</dd>
          </div>
        ))}
      </dl>
      {mode === "view" ? (
        <div className="mt-6 flex justify-end gap-2">
          <button type="button" onClick={() => setMode("vacate")} className={btnGhost}>Check out</button>
          <button type="button" onClick={() => setMode("shift")} className={btnPrimary}>Move to another bed</button>
        </div>
      ) : (
        <>
          <div className="mt-5 space-y-3">
            {mode === "shift" ? (
              <Field label="Move to">
                <select value={target} onChange={(e) => { setTarget(e.target.value); setNewRoom(null); }} className={inp}>
                  <option value="">Choose a free bed…</option>
                  {beds.map(({ room, bed }) => (
                    <option key={`${room.id}:${bed}`} value={`${room.id}:${bed}`}>
                      {room.block} · Room {room.room_no} · bed {bed} ({GENDER_LABEL[room.for_gender]})
                    </option>
                  ))}
                </select>
              </Field>
            ) : (
              <Field label="Reason">
                <input value={reason} onChange={(e) => setReason(e.target.value)} maxLength={200} placeholder="e.g. Left school, became a day scholar" className={inp} />
              </Field>
            )}
            <Field label={mode === "shift" ? "Moving on" : "Leaving on"}>
              <input type="date" value={on} onChange={(e) => setOn(e.target.value)} className={inp} />
            </Field>
            {mode === "shift" && target && (
              <div className="rounded-xl border border-slate-100 bg-slate-50/60 p-3" data-testid="shift-charges">
                <div className="grid gap-3 sm:grid-cols-3">
                  <Field label="Room charge (₹)" hint={targetType ? `Standard charge, ${targetType.label}` : "New room's type not in Hostel Setup"}>
                    <input type="number" min={0} value={roomAmt} onChange={(e) => setNewRoom(e.target.value)} className={inp} />
                  </Field>
                  <Field label="Mess charge (₹)" hint={r.meal_plan ? r.meal_plan : "No mess plan"}>
                    <input type="number" min={0} value={messAmt} onChange={(e) => setNewMess(e.target.value)} className={inp} />
                  </Field>
                  <div>
                    <span className="mb-1.5 block text-sm font-semibold text-slate-700">Monthly fee</span>
                    <p className="flex h-11 items-center text-lg font-bold text-ink-900" data-testid="shift-total">{money(moveTotal)}</p>
                  </div>
                </div>
                <p className="mt-2 text-xs text-slate-500">From the moving day the new stay is billed room {money(Number(roomAmt) || 0)} + mess {money(Number(messAmt) || 0)} = {money(moveTotal)} a month (was {money(r.monthly_fee)}).</p>
              </div>
            )}
          </div>
          {err && <p className="mt-3 text-sm text-rose-600">{err}</p>}
          <div className="mt-6 flex justify-end gap-2">
            <button type="button" onClick={() => { setMode("view"); setErr(""); }} className={btnGhost}>Back</button>
            <button type="button" disabled={go.isPending || (mode === "shift" ? !target || !chargesReady : reason.trim().length < 2)} onClick={() => go.mutate()} className={btnPrimary}>
              {mode === "shift" ? "Move" : "Check out"}
            </button>
          </div>
        </>
      )}
    </Modal>
  );
}
