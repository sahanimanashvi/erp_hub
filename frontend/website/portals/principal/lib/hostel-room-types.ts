/**
 * Hostel Setup's room types as Rooms & Beds and Hostel Registration pick them.
 *
 * A school may set up one name twice, as AC and as Non-AC, each with its own beds
 * and fee (DPS School: Standard AC 4 beds, Standard Non-AC 5 beds). Picked by the
 * bare name, the two were one: Add a room offered "Standard" twice, both described
 * as whichever came first (the AC one), and the room took that one's beds, so a
 * Non-AC room could not be added (sheet Pushkar BUG-168). A name held more than
 * once is now told apart by its AC / Non-AC, as "Standard (AC)"; a name held once
 * stays as it is, so rooms already saved under it keep matching. The API checks a
 * room's type against the same names (app/hostel_flow.room_type_labels).
 */

export type SetupRoomTypeData = { type?: string; beds?: number; fee?: number; ac?: string; status?: string };
/** ``name`` is the bare Setup name; ``label`` is what a room or registration stores and the lists show. */
export type SetupRoomType = { label: string; name: string; ac: string; beds: number; fee: number };

const squash = (v?: string | null) => (v ?? "").split(/\s+/).filter(Boolean).join(" ");
const key = (v?: string | null) => squash(v).toLowerCase();

/** The active room types, each with the label it is picked by. */
export function roomTypeChoices(rows: SetupRoomTypeData[]): SetupRoomType[] {
  const types = rows
    .filter((d) => d.status !== "Inactive" && squash(d.type))
    .map((d) => ({ name: squash(d.type), ac: typeof d.ac === "string" ? squash(d.ac) : "", beds: Number(d.beds) || 0, fee: Number(d.fee) || 0 }));
  const count = new Map<string, number>();
  for (const t of types) count.set(key(t.name), (count.get(key(t.name)) ?? 0) + 1);
  return types.map((t) => ({ ...t, label: t.ac && (count.get(key(t.name)) ?? 0) > 1 ? `${t.name} (${t.ac})` : t.name }));
}

/**
 * The Setup room type a stored value is. Its label first; else a bare name saved
 * before the name was set up twice, which is the one type of that name, or the
 * one with the room's beds when only that tells them apart. Undefined when it
 * cannot be told, so a fee is never taken from the wrong variant.
 */
export function findRoomType(types: SetupRoomType[], stored?: string | null, beds?: number): SetupRoomType | undefined {
  const k = key(stored);
  if (!k) return undefined;
  const exact = types.find((t) => key(t.label) === k);
  if (exact) return exact;
  const same = types.filter((t) => key(t.name) === k);
  if (same.length === 1) return same[0];
  const byBeds = beds ? same.filter((t) => t.beds === beds) : [];
  return byBeds.length === 1 ? byBeds[0] : undefined;
}

/** How a room type reads in a list: its label, AC / Non-AC where the label does not already say it, beds and fee. */
export function roomTypeOption(t: SetupRoomType, money: (n: number) => string): string {
  const ac = t.ac && t.label === t.name ? ` · ${t.ac}` : "";
  return `${t.label}${ac} · ${t.beds} ${t.beds === 1 ? "bed" : "beds"} · ${money(t.fee)}/month`;
}
