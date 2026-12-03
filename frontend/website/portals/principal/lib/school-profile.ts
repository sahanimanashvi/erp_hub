/**
 * The school profile's rules, as erp-service holds them (app/setting_rules.py,
 * profile_problem), for Setup > School Profile & Branding and the School Setup
 * wizard's profile step (Principal BUG-292 to BUG-302).
 */

import { CITY_STATE, INDIAN_STATES, STATE_CITIES, canonicalState } from "./india-places";

/** An Indian state as the list spells it, however it was saved ("UP", "J&K"): what the State list shows. */
export function withCanonicalState<T extends Record<string, unknown>>(d: T): T {
  const country = String(d.country ?? "India").trim().toLowerCase();
  const found = country === "india" && d.state ? canonicalState(String(d.state)) : null;
  return found && found !== d.state ? { ...d, state: found } : d;
}

/** Required on every save of the profile, marked * on the form (BUG-293, BUG-296). */
export const PROFILE_REQUIRED: Record<string, string> = {
  schoolName: "School name", schoolCode: "School code", board: "Affiliation board", address: "Address",
  city: "City", state: "State", country: "Country", phone: "Phone", email: "Contact email", principalName: "Principal name",
};
/** Every field of the profile itself: a save that changes none of them (a logo alone) is not a profile save. */
export const PROFILE_FIELDS = [...Object.keys(PROFILE_REQUIRED), "regNo", "website"];

/** 4 to 15 capital letters and digits, at least one digit, "-" or "/" only between groups (BUG-297). */
export const SCHOOL_CODE_RULE = "4 to 15 capital letters and digits, with at least one digit (e.g. DPS01 or 12345)";
const SCHOOL_CODE = /^(?=.*[0-9])[A-Z0-9]+([/-][A-Z0-9]+)*$/;
const EMAIL = /^[A-Za-z0-9._%+-]+@[A-Za-z0-9-]+(\.[A-Za-z0-9-]+)*\.[A-Za-z]{2,}$/;
const PLACE = /^[A-Za-z][A-Za-z .'-]{1,79}$/;

type Doc = Record<string, unknown>;
const v = (d: Doc | null | undefined, k: string) => String(d?.[k] ?? "").trim().replace(/\s+/g, " ");

/** The required fields still empty. */
export function missingProfile(d: Doc): string[] {
  return Object.entries(PROFILE_REQUIRED).filter(([k]) => !v(d, k)).map(([, label]) => label);
}

/** Whether a save touches the profile (anything but a logo-only change of a stored profile). */
export function isProfileSave(value: Doc, before?: Doc | null): boolean {
  if (!before || Object.keys(before).length === 0) return true;
  return PROFILE_FIELDS.some((k) => v(value, k).toLowerCase() !== v(before, k).toLowerCase());
}

const words = (s: string) => ` ${(s.toLowerCase().match(/[a-z]+/g) ?? []).join(" ")} `;
/** A state or union territory named in whole words inside a typed city, "South Delhi" or
 *  "Delhi NCR" (Principal BUG-039), as erp-service's state_named_in; null when none. */
export function stateNamedIn(city: string): string | null {
  const padded = words(city);
  return INDIAN_STATES.find((s) => padded.includes(words(s))) ?? null;
}

/** The first field of a whole profile that is missing or out of shape, with why; null when it is complete.
 *  Every field is checked, touched or not, as erp-service does (setting_rules.profile_field_problem). */
export function profileFieldProblem(d: Doc): { field: string; message: string } | null {
  for (const [k, label] of Object.entries(PROFILE_REQUIRED)) if (!v(d, k)) return { field: k, message: `${label} is required.` };
  if (!EMAIL.test(v(d, "email"))) return { field: "email", message: "Enter a valid contact email, like office@school.edu.in." };
  const india = v(d, "country").toLowerCase() === "india";
  const phone = v(d, "phone");
  if (india) {
    if (!/^[0-9]{10}$/.test(phone)) return { field: "phone", message: "The phone number is exactly 10 digits, numbers only." };
    if (phone.startsWith("0")) return { field: "phone", message: "Enter the phone without the leading 0: exactly 10 digits." };
  } else if (!/^\+?[0-9]{7,15}$/.test(phone.replace(/ /g, ""))) return { field: "phone", message: "Enter the phone as 7 to 15 digits (a + in front is allowed)." };
  const code = v(d, "schoolCode");
  if (code.length < 4 || code.length > 15 || !SCHOOL_CODE.test(code)) return { field: "schoolCode", message: `The school code is ${SCHOOL_CODE_RULE}.` };
  if (v(d, "regNo") && !/^(?=.*[0-9])[A-Za-z0-9][A-Za-z0-9 ./-]{2,39}$/.test(v(d, "regNo")))
    return { field: "regNo", message: "The registration number is letters and digits (with . / - ), not an email address." };
  if (!/^[A-Za-z][A-Za-z .'-]{1,79}$/.test(v(d, "principalName"))) return { field: "principalName", message: "The principal's name takes letters only." };
  if (v(d, "website") && !/^(https?:\/\/)?[A-Za-z0-9-]+(\.[A-Za-z0-9-]+)+(\/\S*)?$/.test(v(d, "website")))
    return { field: "website", message: "Enter the website as an address, like www.school.edu.in." };
  const city = v(d, "city");
  if (india) {
    const state = canonicalState(v(d, "state"));
    if (!state) return { field: "state", message: `“${v(d, "state")}” is not a state or union territory of India. Choose it from the list.` };
    const home = CITY_STATE[city.toLowerCase()];
    if (home && home !== state) return { field: "city", message: `${city} is in ${home}, not ${state}.` };
    const listed = (STATE_CITIES[state] ?? []).some((c) => c.toLowerCase() === city.toLowerCase());
    if (!listed) {
      // "Other": a town the list does not carry, typed; a name, and not another state's.
      if (!PLACE.test(city)) return { field: "city", message: "The city takes letters only." };
      const named = canonicalState(city);
      if (named && named !== state) return { field: "city", message: `${named} is a state, not a city of ${state}.` };
      const inside = stateNamedIn(city);
      if (inside && inside !== state) return { field: "city", message: `${city} names ${inside}, not a town in ${state}.` };
    }
  } else if (!PLACE.test(city)) return { field: "city", message: "The city takes letters only." };
  return null;
}

/** Why the profile cannot be saved, or null. Round 2: a profile save is checked whole, so a profile
 *  stored before the rules no longer saves with its email, phone or address empty (BUG-293). */
export function profileProblem(value: Doc, before?: Doc | null): string | null {
  return isProfileSave(value, before) ? profileFieldProblem(value)?.message ?? null : null;
}

/** India, loosely (mainland and islands): a point outside is a typo or the two numbers swapped. */
export const INDIA_LAT: [number, number] = [6, 37.5];
export const INDIA_LNG: [number, number] = [68, 97.5];

/** The school's pincode and map location, both optional (sheet round 10, BUG-68), as erp-service's
 *  setting_rules.location_problem: a 6-digit pincode, and a latitude and longitude given together, in range. */
export function locationProblem(d: Doc): { field: string; message: string } | null {
  const pin = v(d, "pincode");
  if (pin) {
    if (!/^[0-9]+$/.test(pin)) return { field: "pincode", message: "A pincode is digits only." };
    if (pin.length !== 6) return { field: "pincode", message: "A pincode is 6 digits." };
    if (pin.startsWith("0")) return { field: "pincode", message: "A pincode does not start with 0." };
  }
  const latRaw = v(d, "latitude"), lngRaw = v(d, "longitude");
  if (!latRaw && !lngRaw) return null;
  if (!latRaw) return { field: "latitude", message: "Enter the latitude too, or clear the longitude." };
  if (!lngRaw) return { field: "longitude", message: "Enter the longitude too, or clear the latitude." };
  const num = (s: string) => (/^[-+]?(\d+\.?\d*|\.\d+)$/.test(s) ? Number(s) : NaN);
  const lat = num(latRaw), lng = num(lngRaw);
  if (!Number.isFinite(lat) || lat < -90 || lat > 90) return { field: "latitude", message: "The latitude is a number from -90 to 90, like 28.6139." };
  if (!Number.isFinite(lng) || lng < -180 || lng > 180) return { field: "longitude", message: "The longitude is a number from -180 to 180, like 77.2090." };
  const country = v(d, "country").toLowerCase();
  if ((country === "" || country === "india") && (lat < INDIA_LAT[0] || lat > INDIA_LAT[1] || lng < INDIA_LNG[0] || lng > INDIA_LNG[1])) {
    return { field: "latitude", message: "That point is outside India. Check the latitude (about 6 to 37) and the longitude (about 68 to 97): they may be the wrong way round." };
  }
  return null;
}

/** An Indian phone as its 10 digits: a +91 / 0 in front and spaces or dashes dropped, as the API stores it. */
export function tenDigitPhone(raw: string): string {
  const t = raw.trim();
  if (!/^(\+?91[ -]?|0)?[0-9][0-9 -]{8,14}$/.test(t)) return t;
  let d = t.replace(/[ -]/g, "");
  if (d.startsWith("+91")) d = d.slice(3);
  else if (d.length === 12 && d.startsWith("91")) d = d.slice(2);
  else if (d.length === 11 && d.startsWith("0")) d = d.slice(1);
  return d;
}

/** The currency a country's schools bill in, picked when the country changes (BUG-300). */
export const COUNTRY_CURRENCY: Record<string, string> = {
  India: "Indian Rupee (₹)", "United Arab Emirates": "UAE Dirham (د.إ)", Singapore: "Singapore Dollar (S$)",
  "United States": "US Dollar ($)", "United Kingdom": "Pound Sterling (£)", Canada: "Canadian Dollar (C$)",
  Australia: "Australian Dollar (A$)", "New Zealand": "New Zealand Dollar (NZ$)", Ireland: "Euro (€)", Qatar: "Qatari Riyal (QR)",
  "Saudi Arabia": "Saudi Riyal (SR)", Kuwait: "Kuwaiti Dinar (KD)", Bahrain: "Bahraini Dinar (BD)", Oman: "Omani Rial (OMR)",
  Nepal: "Nepalese Rupee (Rs)", Bhutan: "Bhutanese Ngultrum (Nu)", Bangladesh: "Bangladeshi Taka (৳)", "Sri Lanka": "Sri Lankan Rupee (Rs)",
  Pakistan: "Pakistani Rupee (Rs)", Malaysia: "Malaysian Ringgit (RM)", Indonesia: "Indonesian Rupiah (Rp)", Thailand: "Thai Baht (฿)",
  Philippines: "Philippine Peso (₱)", Vietnam: "Vietnamese Dong (₫)", China: "Chinese Yuan (¥)", "Hong Kong": "Hong Kong Dollar (HK$)",
  Japan: "Japanese Yen (¥)", "South Korea": "South Korean Won (₩)", "South Africa": "South African Rand (R)", Kenya: "Kenyan Shilling (KSh)",
  Nigeria: "Nigerian Naira (₦)", Ghana: "Ghanaian Cedi (GH₵)", Tanzania: "Tanzanian Shilling (TSh)", Egypt: "Egyptian Pound (E£)",
  Germany: "Euro (€)", France: "Euro (€)", Netherlands: "Euro (€)", Switzerland: "Swiss Franc (CHF)", Sweden: "Swedish Krona (kr)",
  Norway: "Norwegian Krone (kr)", Denmark: "Danish Krone (kr)", Spain: "Euro (€)", Italy: "Euro (€)", Portugal: "Euro (€)",
  Brazil: "Brazilian Real (R$)", Mexico: "Mexican Peso (MX$)", Mauritius: "Mauritian Rupee (Rs)",
};
export const CURRENCIES = [...new Set(Object.values(COUNTRY_CURRENCY))];

/** "08:30 AM - 02:30 PM" <-> two 24-hour times for the time pickers (BUG-300). */
export function parseTiming(s: string): { start: string; end: string } {
  const m = /^(\d{1,2}):(\d{2}) ?(AM|PM) ?- ?(\d{1,2}):(\d{2}) ?(AM|PM)$/i.exec(s.trim());
  if (!m) return { start: "", end: "" };
  const to24 = (h: string, mm: string, ap: string) => `${String((Number(h) % 12) + (ap.toUpperCase() === "PM" ? 12 : 0)).padStart(2, "0")}:${mm}`;
  return { start: to24(m[1]!, m[2]!, m[3]!), end: to24(m[4]!, m[5]!, m[6]!) };
}
export function formatTiming(start: string, end: string): string {
  const to12 = (t: string) => {
    const [h, mm] = t.split(":").map(Number);
    return `${String(((h! + 11) % 12) + 1).padStart(2, "0")}:${String(mm).padStart(2, "0")} ${h! >= 12 ? "PM" : "AM"}`;
  };
  return start && end ? `${to12(start)} - ${to12(end)}` : "";
}

/** A stored profile as the form shows it, in the spellings the API stores: the state and a listed
 *  city as the list spells them, an Indian phone as 10 digits, the code upper case and the
 *  country's currency (BUG-292, BUG-297, BUG-300). */
export function withCanonicalProfile<T extends Record<string, unknown>>(d: T): T {
  const out: Record<string, unknown> = { ...withCanonicalState(d) };
  const country = String(out.country ?? "India").trim();
  if (country.toLowerCase() === "india") {
    if (typeof out.phone === "string") out.phone = tenDigitPhone(out.phone);
    const state = String(out.state ?? "");
    const city = String(out.city ?? "").trim().replace(/\s+/g, " ");
    const listed = (STATE_CITIES[state] ?? []).find((c) => c.toLowerCase() === city.toLowerCase());
    if (listed) out.city = listed;
  }
  if (typeof out.schoolCode === "string") out.schoolCode = out.schoolCode.trim().toUpperCase();
  // The API stores a map location as two numbers; the form's boxes hold text.
  for (const k of ["latitude", "longitude"]) if (typeof out[k] === "number") out[k] = String(out[k]);
  if (COUNTRY_CURRENCY[country]) out.currency = COUNTRY_CURRENCY[country];
  return out as T;
}
