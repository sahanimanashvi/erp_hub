"use client";

import { useQuery } from "@tanstack/react-query";
import { api, ApiClientError } from "@skolar/api";
import { canonicalState } from "@principal/lib/india-places";

/**
 * Does the pincode belong to the state and city picked beside it (Principal
 * sheet round 9, BUG-01)? Six digits are looked up in India Post's directory
 * through the server - the same lookup the enquiry form fills its place from.
 *
 * - A pincode in another state, or one that does not exist, is an error: the
 *   form says so at the field and refuses to save (`blocks`).
 * - A pincode in another city is a warning only. India Post names the
 *   district, not the town (Noida's pincodes say "Gautam Buddha Nagar"), so a
 *   right pincode can disagree with a right city; the office is told and decides.
 * - The directory being unreachable never blocks a save.
 */
export type PinCheck = { tone: "ok" | "bad" | "warn" | "muted"; text: string; blocks: boolean };

const norm = (s: string) => s.toLowerCase().replace(/[^a-z]/g, "");

export function usePincodeCheck(pincode: string, state: string, city: string): PinCheck {
  const pin = pincode.trim();
  const shaped = /^[1-9][0-9]{5}$/.test(pin);
  const q = useQuery({
    queryKey: ["pincode", pin],
    queryFn: () => api.pincode(pin),
    enabled: shaped,
    retry: false,
    staleTime: Infinity,
  });
  if (!pin) return { tone: "muted", text: "", blocks: false };
  if (!/^[0-9]+$/.test(pin)) return { tone: "bad", text: "A pincode is digits only.", blocks: true };
  if (pin.length !== 6) return { tone: "bad", text: "A pincode is 6 digits.", blocks: true };
  if (!shaped) return { tone: "bad", text: "A pincode does not start with 0.", blocks: true };
  if (q.isFetching && !q.data) return { tone: "muted", text: "Checking the pincode…", blocks: false };
  if (q.isError) {
    if (q.error instanceof ApiClientError && q.error.status === 404) {
      return { tone: "bad", text: `Pincode ${pin} does not exist. Check the number.`, blocks: true };
    }
    return { tone: "warn", text: "Could not check the pincode just now.", blocks: false };
  }
  const d = q.data;
  if (!d) return { tone: "muted", text: "", blocks: false };
  const place = `${d.city}, ${d.state}`;
  const picked = state.trim() ? canonicalState(state) ?? state.trim() : "";
  const found = canonicalState(d.state) ?? d.state;
  if (picked && found && norm(picked) !== norm(found)) {
    return { tone: "bad", text: `Pincode ${pin} is in ${place}, not ${picked}. Correct the pincode or the state.`, blocks: true };
  }
  const c = norm(city);
  if (c && ![d.city, ...(d.areas ?? [])].some((x) => { const n = norm(x); return n && (n.includes(c) || c.includes(n)); })) {
    return { tone: "warn", text: `Pincode ${pin} is in ${place}, not ${city.trim()}. Check the city.`, blocks: false };
  }
  return { tone: "ok", text: place, blocks: false };
}

const TONE: Record<PinCheck["tone"], string> = {
  ok: "text-emerald-600",
  bad: "text-red-600",
  warn: "text-amber-600",
  muted: "text-slate-400",
};

/** The one-line note under the Pincode field. */
export function PinNote({ check }: { check: PinCheck }) {
  if (!check.text) return null;
  return <p className={`mt-1 text-xs ${TONE[check.tone]}`} role={check.tone === "bad" ? "alert" : undefined}>{check.text}</p>;
}
