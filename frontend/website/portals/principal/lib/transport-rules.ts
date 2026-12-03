/**
 * What a bus, a driver and a transport name must look like, in the form and
 * in erp-service's record rules (app/record_rules.py), which hold the same
 * shapes (Principal BUG-248 to BUG-252).
 */

/** A school bus seats at most this many: 66666666666666 was saved as a capacity. */
export const SEATS_MAX = 100;

/** "ka-01 ab 1234" and "KA01AB1234" are one registration. */
export const normVehicleNo = (s: string) => s.toUpperCase().replace(/[\s-]/g, "");

// State code, RTO number, series letters, number: KA01AB1234, DL1CA1234;
// or the Bharat series, 22BH1234AB.
const VEHICLE = /^[A-Z]{2}\d{1,2}[A-Z]{0,3}\d{1,4}$/;
const BHARAT = /^\d{2}BH\d{4}[A-Z]{1,2}$/;

export function vehicleNoProblem(raw: string): string | null {
  const v = normVehicleNo(raw);
  if (!v) return "Vehicle number is required.";
  if (!VEHICLE.test(v) && !BHARAT.test(v)) return "Enter the registration number as on the RC, like KA01AB1234 or 22BH1234AB.";
  return null;
}

export function seatsProblem(raw: string): string | null {
  const s = raw.trim();
  if (!s) return "Seats are required.";
  if (!/^\d+$/.test(s) || Number(s) < 1) return "Seats must be a whole number greater than zero.";
  if (Number(s) > SEATS_MAX) return `Seats can be at most ${SEATS_MAX}.`;
  return null;
}

/**
 * A driving licence as the Sarathi system writes it: state, RTO, year, number.
 * "MH-14 2011/0012345" is MH1420110012345 (Principal BUG-042).
 */
export const normLicence = (s: string) => s.toUpperCase().replace(/[\s.\/-]/g, "");
/** The longest a licence is typed with its separators: "MH-14 / 2011 / 0012345". */
export const LICENCE_INPUT_MAX = 22;

export function licenceProblem(raw: string): string | null {
  const v = normLicence(raw);
  if (!v) return "Driving licence no. is required.";
  if (!/^[A-Z]{2}\d{13}$/.test(v)) return "Enter the licence number as on the licence: 2 letters and 13 digits, like KA0120190012345.";
  return null;
}

/** An Aadhaar number: 12 digits, not starting with 0 or 1 (BUG-351). */
export const normAadhaar = (s: string) => s.replace(/[\s-]/g, "");
export function aadhaarProblem(raw: string): string | null {
  const v = normAadhaar(raw);
  if (!v) return "Aadhaar number is required.";
  if (!/^[2-9]\d{11}$/.test(v)) return "An Aadhaar number is 12 digits and does not start with 0 or 1.";
  return null;
}

/**
 * A driver is an adult (the youngest a licence is issued at) and not past the
 * age a school would put at the wheel of a bus; 10000000000 was saved as an
 * age (Principal BUG-043). The same range as record_rules.check_driver.
 */
export const DRIVER_AGE_MIN = 18;
export const DRIVER_AGE_MAX = 70;
export function driverAgeProblem(raw: string): string | null {
  const a = raw.trim();
  if (!a) return "Age is required.";
  if (!/^\d+$/.test(a) || Number(a) < DRIVER_AGE_MIN || Number(a) > DRIVER_AGE_MAX) return `Age must be a whole number from ${DRIVER_AGE_MIN} to ${DRIVER_AGE_MAX}.`;
  return null;
}

const JUNK = new Set(["test", "testing", "dummy", "demo", "sample", "abc", "abcd", "xyz", "xxx", "asdf", "qwerty", "na", "n/a", "nil", "none", "null"]);

// Characters no name a school types needs: what a held-down shift row, a pasted
// script or a test string leaves behind ("@@@", "<b>", "$%^&").
const NAME_SYMBOLS = /[@$%^*!?<>{}[\]|\\~`=;"_]/;
const VOWELLESS_WORD = /\b[b-df-hj-np-tv-xz]{5,}\b/i;
const LETTER_RUN = /([a-z])\1{3,}|([a-z]{2})\2{2,}/i;
// Five keys in a row along a keyboard row or the alphabet: "asdfg", "qwert", "abcde".
const KEY_RUNS = ["qwertyuiop", "asdfghjkl", "zxcvbnm", "abcdefghijklmnopqrstuvwxyz"];
const keyboardRun = (n: string) => {
  const letters = n.toLowerCase().replace(/[^a-z]/g, "");
  return KEY_RUNS.some((row) => Array.from({ length: row.length - 4 }, (_, i) => row.slice(i, i + 5)).some((run) => letters.includes(run)));
};

/**
 * A name people will read on a list: has letters, starts with a letter or
 * digit, no stray symbols, is not a placeholder, a key held down ("aaaa",
 * "Busssss", "jkjkjk"), a keyboard run ("asdfgh", "qwert") or a run with no
 * vowel ("sdfgh"), and is `min` to `max`
 * characters. "3M", "TV" and "Bus Fee - Zone A" pass. The same rule as
 * erp-service's record_rules.name_problem (Principal BUG-251, BUG-253, BUG-266).
 */
export function nameProblem(raw: string, label: string, max = 80, min = 2): string | null {
  const n = raw.trim().replace(/\s+/g, " ");
  if (!n) return `${label} is required.`;
  if (n.length > max) return `${label} can be at most ${max} characters.`;
  if (n.length < min) return `${label} needs at least ${min} characters.`;
  const letters = n.replace(/[^A-Za-z]/g, "");
  const squeezed = n.toLowerCase().replace(/\s/g, "");
  if (!letters || JUNK.has(n.toLowerCase()) || (squeezed.length > 1 && new Set(squeezed).size === 1)) return `Enter a real ${label.toLowerCase()}, in words.`;
  if (NAME_SYMBOLS.test(n) || !/^[A-Za-z0-9]/.test(n)) return `${label} can use letters, digits, spaces and . , - & ' ( ) / + # only, and starts with a letter or digit.`;
  if (LETTER_RUN.test(n) || VOWELLESS_WORD.test(n) || keyboardRun(n)) return `Enter a real ${label.toLowerCase()}, in words.`;
  return null;
}

/** A transport fee type's name: 3 to 50 characters, read on every transport bill (BUG-251). */
export const FEE_TYPE_NAME_MIN = 3;
export const FEE_TYPE_NAME_MAX = 50;
export const feeTypeNameProblem = (raw: string) => nameProblem(raw, "Fee type name", FEE_TYPE_NAME_MAX, FEE_TYPE_NAME_MIN);

/**
 * A child's two trips on one route, as the assignment screens say them
 * (Principal BUG-353, TEST 2 BUG-036): "Pickup: Green Park at 07:30" and
 * "Drop: MG Road at 15:10". The pickup time is the stop's morning `time`, the
 * drop time its `drop_time` on the way home; a stop with no time set is named
 * alone. A blank drop stop is where they board, as the API stores it.
 */
export function tripLines(
  stops: ReadonlyArray<{ name: string; time?: string | null; drop_time?: string | null }> | undefined,
  pickup: string | null | undefined,
  drop: string | null | undefined,
): { pickup: string; drop: string } | null {
  if (!pickup) return null;
  const at = (name: string) => (stops ?? []).find((s) => s.name === name);
  const dropName = drop || pickup;
  const pt = at(pickup)?.time;
  const dt = at(dropName)?.drop_time;
  return {
    pickup: `Pickup: ${pickup}${pt ? ` at ${pt}` : ""}`,
    drop: `Drop: ${dropName}${dt ? ` at ${dt}` : ""}`,
  };
}

/** A stop with its time on that run, as a picker option: "Green Park · 07:30". */
export const stopOption = (s: { name: string; time?: string | null; drop_time?: string | null }, run: "pickup" | "drop") => {
  const t = run === "pickup" ? s.time : s.drop_time;
  return t ? `${s.name} · ${t}` : s.name;
};
