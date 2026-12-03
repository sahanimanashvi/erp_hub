import { api } from "@skolar/api";

/** One parent as a student form collected them, before they are a record. */
export type ParentDetails = {
  name: string;
  relation: "father" | "mother" | "guardian";
  phone?: string;
  email?: string;
};

/**
 * The father, mother and guardian a student form holds, in that order.
 *
 * Only the ones actually filled in. Relation follows the box the name was typed
 * into, which is the only thing that distinguishes them: the forms have a
 * Father Name, a Mother Name and a Guardian Name, not a relation picker.
 */
export function parentsFrom(f: {
  fatherName?: string;
  fatherContact?: string;
  motherName?: string;
  motherContact?: string;
  guardianName?: string;
  guardianPhone?: string;
  guardianEmail?: string;
  parentEmail?: string;
}): ParentDetails[] {
  const out: ParentDetails[] = [];
  const add = (
    name: string | undefined,
    relation: ParentDetails["relation"],
    phone?: string,
    email?: string,
  ) => {
    const n = (name ?? "").trim();
    if (!n) return;
    out.push({ name: n, relation, phone: (phone ?? "").trim(), email: (email ?? "").trim() });
  };
  add(f.fatherName, "father", f.fatherContact, f.parentEmail);
  add(f.motherName, "mother", f.motherContact, f.parentEmail);
  add(f.guardianName, "guardian", f.guardianPhone, f.guardianEmail);
  return out;
}

/**
 * Give a student the guardian records their form describes.
 *
 * The admission and Edit Student forms collect Father / Mother / Guardian and
 * stored them only inside `students.profile`. Parents is a relational module
 * reading `guardians` + `student_guardians`, so those names were invisible to
 * it: the student's own profile said "No guardians linked to this student", the
 * Parents list did not show them, and none of them could be given a parent
 * login — while the same names sat in the record all along.
 *
 * Idempotent by (name, relation): saving the same form twice does not stack up
 * duplicate fathers. A parent already on record gets the phone the form now
 * holds, so editing Father's Contact changes the number the roster, the
 * profile and Parents show - not only the form's copy of it. A guardian the
 * school added by hand and did not name on the form is left alone.
 *
 * Best-effort by design. A student who exists with no guardian row can be given
 * one from the Parents screen; a failed admission cannot be undone.
 */
export async function syncGuardians(studentId: string, parents: ParentDetails[]): Promise<void> {
  if (!parents.length) return;
  type Existing = { id?: string; first_name?: string | null; last_name?: string | null; relation?: string | null; phone?: string | null };
  let existing: Existing[] = [];
  try {
    existing = await api.studentGuardians(studentId);
  } catch {
    existing = [];
  }
  const full = (g: Existing) =>
    `${g.first_name ?? ""} ${g.last_name ?? ""}`.trim().toLowerCase();

  let first = true;
  for (const p of parents) {
    const already = existing.find(
      (g) => full(g) === p.name.toLowerCase() && (g.relation ?? "").toLowerCase() === p.relation,
    );
    if (already) {
      if (already.id && p.phone && p.phone !== (already.phone ?? "").trim()) {
        try {
          await api.updateGuardian(already.id, { phone: p.phone });
        } catch {
          // As below: one parent failing must not cost the save itself.
        }
      }
      first = false;
      continue;
    }
    const parts = p.name.split(/\s+/);
    try {
      await api.addGuardian(studentId, {
        first_name: parts[0],
        ...(parts.length > 1 ? { last_name: parts.slice(1).join(" ") } : {}),
        relation: p.relation,
        ...(p.phone ? { phone: p.phone } : {}),
        ...(p.email ? { email: p.email } : {}),
        is_primary: first && existing.length === 0,
      });
    } catch {
      // One parent failing must not cost the others, nor the save itself.
    }
    first = false;
  }
}
