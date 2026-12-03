import { api } from "@skolar/api";

// What an ID card says about the school, and how long it is good for.
//
// Both were invented in the page that printed them: every student card in every
// school carried "123 School Road, Bangalore 560001", every staff card "School
// campus address" or "12 Campus Road, Springfield", and both were valid until
// the 31st of March two calendar years out — "31 Mar 2028" on a card issued in
// a session ending 31 Mar 2026. An identity document that states an address
// nobody lives at and a date nobody set is worse than one that leaves them
// blank, so these read what the school actually saved.

/** Setup → General, as the school filled it in. */
export interface SchoolGeneral {
  address?: string;
  city?: string;
  state?: string;
  pincode?: string;
  website?: string;
  phone?: string;
  email?: string;
}

/** The school's address on one line — or nothing, when none is on file. */
export function schoolAddressOf(g: SchoolGeneral | undefined | null): string {
  if (!g) return "";
  const place = [g.city, g.state].map((x) => (x ?? "").trim()).filter(Boolean).join(" ");
  return [(g.address ?? "").trim(), place, (g.pincode ?? "").trim()].filter(Boolean).join(", ");
}

/**
 * When the card stops being valid: the end of the school's current session.
 *
 * An academic year is named "2025-26" or "2025-2026" and ends on the 31st of
 * March of its second half. With no session on file, the next 31 March.
 */
export function idCardValidTill(years: { name?: string | null; code?: string | null; is_current?: boolean }[] | undefined): string {
  const current = years?.find((y) => y.is_current) ?? years?.[0];
  const label = `${current?.name ?? current?.code ?? ""}`;
  const nums = label.match(/\d+/g);
  if (nums && nums.length >= 2) {
    const start = Number(nums[0]);
    let end = Number(nums[1]);
    if (Number.isFinite(start) && Number.isFinite(end)) {
      if (end < 100) end = Math.floor(start / 100) * 100 + end; // "2025-26" → 2026
      return `31 Mar ${end}`;
    }
  }
  const now = new Date();
  return `31 Mar ${now.getMonth() + 1 > 3 ? now.getFullYear() + 1 : now.getFullYear()}`;
}

/**
 * Who to ring about this child, and what they are to them.
 *
 * The card labelled whoever it found "Guardian", so a father's name was printed
 * under a relationship the school's own record contradicts.
 */
/** The student's linked guardian, as the roster carries it (`guardian_name`,
 *  `guardian_phone`). A family admitted before the admission form kept the
 *  parents' names in the profile has them only there (Principal BUG-133). */
export type LinkedGuardian = { guardian_name?: string | null; guardian_phone?: string | null };

export function emergencyFrom(p: Record<string, unknown>, linked?: LinkedGuardian): { name: string; relation: string; phone: string } {
  const v = (k: string) => `${p[k] ?? ""}`.trim();
  const g = (linked?.guardian_name ?? "").trim();
  const [name, relation] = v("fatherName")
    ? [v("fatherName"), "Father"]
    : v("guardianName")
      ? [v("guardianName"), "Guardian"]
      : v("motherName")
        ? [v("motherName"), "Mother"]
        : g
          ? [g, "Guardian"]
          : v("parent")
            ? [v("parent"), "Parent"]
            : ["—", "—"];
  return { name, relation, phone: v("fatherContact") || v("contact") || v("phone") || (linked?.guardian_phone ?? "").trim() || "—" };
}

/** The parent row on the back of a student card, labelled for whoever it is. */
export function guardianRow(p: Record<string, unknown>, linked?: LinkedGuardian): { label: string; value: string } {
  const v = (k: string) => `${p[k] ?? ""}`.trim();
  if (v("fatherName")) return { label: "Father's Name", value: v("fatherName") };
  if (v("guardianName")) return { label: "Guardian", value: v("guardianName") };
  if (v("motherName")) return { label: "Mother's Name", value: v("motherName") };
  if ((linked?.guardian_name ?? "").trim()) return { label: "Guardian", value: linked!.guardian_name!.trim() };
  if (v("parent")) return { label: "Parent", value: v("parent") };
  return { label: "Guardian", value: "—" };
}

/** A date as a card prints it, 22/02/2011, whatever way it was stored (BUG-134). */
export function cardDate(raw: unknown): string {
  const s = `${raw ?? ""}`.trim();
  const m = s.match(/^(\d{4})-(\d{2})-(\d{2})/);
  return m ? `${m[3]}/${m[2]}/${m[1]}` : s || "—";
}

/** A phone number, or nothing: a word or a stray value in the phone box is not printed as one. */
export function cardPhone(raw: unknown): string {
  const s = `${raw ?? ""}`.trim();
  return /^\+?[\d\s-]{10,15}$/.test(s) ? s : "—";
}

/** The setting each card type's design is saved under (Setup > ID Card Templates). */
export const STAFF_ID_TEMPLATE_KEY = "staff_id_card_template";

/**
 * The staff card's design: its own once the school has saved one, otherwise the
 * school's student design, which is what every staff card used before the two
 * were separated (STU-140).
 */
export async function staffIdCardTemplate() {
  const own = await api.getSetting(STAFF_ID_TEMPLATE_KEY);
  if (own.value && Object.keys(own.value).length) return own;
  return api.getSetting("id_card_template");
}
