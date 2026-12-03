"use client";

import { RecordsModule, type Field } from "@principal/components/RecordsModule";

const today = () => new Date().toLocaleDateString("en-CA");
const nowHm = () => new Date().toTimeString().slice(0, 5);

/** The same list the API accepts (app/record_rules.py VISITOR_ID_TYPES). */
const ID_TYPES = ["Aadhaar", "PAN", "Driving Licence", "Voter ID", "Passport", "Employee ID", "Other"];

const FIELDS: Field[] = [
  { key: "name", label: "Visitor Name", required: true },
  // A 10-digit mobile number: digits only, all ten (Principal BUG-116).
  { key: "phone", label: "Mobile Number", digits: 10, placeholder: "10-digit mobile" },
  // The visit's date, which the form never asked for: today unless changed, never ahead (BUG-116, BUG-117).
  { key: "visit_date", label: "Visit Date", type: "date", required: true, notFuture: true, defaultValue: today },
  { key: "purpose", label: "Purpose", required: true },
  { key: "host", label: "Host / Meeting" },
  // ID proof seen at the desk (BUG-119).
  { key: "id_type", label: "ID Proof Type", type: "select", options: ID_TYPES },
  { key: "id_number", label: "ID Proof Number" },
  { key: "in_time", label: "In Time", type: "time", defaultValue: nowHm },
  { key: "out_time", label: "Out Time", type: "time" },
];

type Rec = { id: string; data: Record<string, unknown>; created_at?: string | null };

/** A mobile number as its last ten digits, as the API compares them: a visit
 *  logged before the digits-only rule may hold "+91 98765 43210". */
const phoneKey = (v: unknown) => {
  const d = String(v ?? "").replace(/\D/g, "");
  return d.length >= 10 ? d.slice(-10) : d;
};

function samePerson(a: Record<string, unknown>, b: Record<string, string>): boolean {
  const pa = phoneKey(a.phone), pb = phoneKey(b.phone);
  if (pa && pb) return pa === pb;
  const n = (x: unknown) => String(x ?? "").toLowerCase().split(/\s+/).filter(Boolean).join(" ");
  return !!n(a.name) && n(a.name) === n(b.name);
}

/**
 * The visit's times and the one-person-at-a-time rule, as the API holds them
 * (BUG-116, BUG-118): the in time is not later than now on today's date, the
 * out time follows it, an ID type comes with its number, and one person is not
 * in two visits at once: not at the same time, not inside another of their
 * visits, and not again while still checked in.
 */
function validate(v: Record<string, string>, rows: Rec[], changed: (key: string) => boolean): string {
  const date = v.visit_date ?? "", tin = v.in_time ?? "", tout = v.out_time ?? "";
  // Each rule only when the save changes a field it reads (as the API does).
  const on = (...keys: string[]) => keys.some(changed);
  if (on("visit_date", "in_time") && date === today() && tin && tin > nowHm()) return "The in time cannot be later than now.";
  if (on("in_time", "out_time") && tin && tout && tout <= tin) return "The out time has to be after the in time.";
  if (on("id_type", "id_number") && v.id_type && !(v.id_number ?? "").trim()) return `Enter the ${v.id_type} number.`;
  if (!on("visit_date", "in_time", "name", "phone")) return "";
  // One person is in one visit at a time (BUG-118): a visit runs from its in
  // time to its out time, an open one to the end of its day, and a new visit
  // may not overlap another of the same person's, whichever began first.
  const who = v.name || "This visitor";
  for (const r of rows) {
    // A visit saved before Visit Date was on the form is dated by when it was saved.
    const day = r.data.visit_date ? String(r.data.visit_date).slice(0, 10) : r.created_at ? new Date(r.created_at).toLocaleDateString("en-CA") : "";
    if (day !== date || !samePerson(r.data, v)) continue;
    const oin = String(r.data.in_time ?? "").slice(0, 5), oout = String(r.data.out_time ?? "").slice(0, 5);
    if (tin && oin === tin) return `${who} is already logged in at ${tin} on this date.`;
    const overlaps = !tin || !oin ? !oout : tin < (oout || "24:00") && oin < (tout || "24:00");
    if (!overlaps) continue;
    if (!oout) return `${who} is still checked in from ${oin || "earlier"} that day. Give that visit an out time first.`;
    return `${who} is already logged in from ${oin} to ${oout} that day, which overlaps this visit.`;
  }
  return "";
}

export default function Page() {
  return (
    <RecordsModule filterKeys={["purpose", "host"]} module="visitors" title="Visitors" subtitle="Front-desk visitor log — check-in / check-out." addLabel="Log Visitor"
      fields={FIELDS} columns={["name", "visit_date", "purpose", "host", "in_time", "out_time"]} validate={validate} />
  );
}
