/**
 * Who a parent writes to about the details the school keeps (Parent BUG-117).
 *
 * "Ask the office to correct them" opened Messages with nobody picked, so the
 * parent had to guess who the office is. The contact list is the school's own
 * active staff with their designations; the office (front office, admin,
 * clerk, registrar, reception) is preferred, then the principal or vice
 * principal. Nobody matching means the school has no such contact to message.
 */
export type MessageContact = { user_id: string; name: string; role: string; kind: string };

const OFFICE = /\b(office|admin|administrator|administration|clerk|registrar|reception|receptionist|front ?desk)\b/i;
const HEAD = /\b(principal|head ?master|head ?mistress|head of school|director)\b/i;

export function officeContact(contacts: MessageContact[] | undefined): MessageContact | null {
  const staff = (contacts ?? []).filter((c) => c.kind === "staff");
  const office = staff.find((c) => OFFICE.test(c.role));
  if (office) return office;
  // A principal before a vice principal, when the school has both.
  const heads = staff.filter((c) => HEAD.test(c.role));
  return heads.find((c) => !/\bvice\b/i.test(c.role)) ?? heads[0] ?? null;
}
