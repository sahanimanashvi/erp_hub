"use client";

import { useEffect, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { CircleAlert, CircleCheck, ShieldCheck, X } from "lucide-react";
import { api } from "@skolar/api";
import { Toast, useToast } from "@principal/components/actions";
import { UpiQr } from "@principal/components/UpiQr";
import { btnPrimary, errText, Field, Heading, inp, Loading, Panel, today } from "@principal/lib/ledger-ui";
import { useFeeHeads } from "@principal/lib/fees";

/**
 * Fee Settings: how the fee counter takes money and what it offers. The school's UPI ID (for the QR shown at the
 * counter), the discount for paying the rest of the year at once, and the GST details printed on tax invoices.
 */

type Upi = { vpa: string; payee_name: string };
type Advance = { enabled: boolean; percent: string; last_date: string; heads: string[]; require_all: boolean };
// The discounts schools usually offer, picked from a list rather than typed;
// "Other" still takes any figure (sheet round 9, BUG-37).
const STANDARD_DISCOUNTS = [5, 10, 15, 20, 25];
type Gst = { enabled: boolean; gstin: string; legal_name: string; state: string; state_code: string };

const STATES: Array<[string, string]> = [
  ["01", "Jammu & Kashmir"], ["02", "Himachal Pradesh"], ["03", "Punjab"], ["04", "Chandigarh"], ["05", "Uttarakhand"], ["06", "Haryana"],
  ["07", "Delhi"], ["08", "Rajasthan"], ["09", "Uttar Pradesh"], ["10", "Bihar"], ["11", "Sikkim"], ["12", "Arunachal Pradesh"], ["13", "Nagaland"],
  ["14", "Manipur"], ["15", "Mizoram"], ["16", "Tripura"], ["17", "Meghalaya"], ["18", "Assam"], ["19", "West Bengal"], ["20", "Jharkhand"],
  ["21", "Odisha"], ["22", "Chhattisgarh"], ["23", "Madhya Pradesh"], ["24", "Gujarat"], ["26", "Dadra & Nagar Haveli and Daman & Diu"],
  ["27", "Maharashtra"], ["29", "Karnataka"], ["30", "Goa"], ["31", "Lakshadweep"], ["32", "Kerala"], ["33", "Tamil Nadu"], ["34", "Puducherry"],
  ["35", "Andaman & Nicobar Islands"], ["36", "Telangana"], ["37", "Andhra Pradesh"], ["38", "Ladakh"],
];
const GSTIN = /^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z][1-9A-Z]Z[0-9A-Z]$/;
// Placeholder words typed to get past a required box (mirrors app/setting_rules.py).
const JUNK = new Set(["test", "testing", "dummy", "demo", "sample", "abc", "abcd", "xyz", "xxx", "na", "n/a", "nil", "none", "asdf", "qwerty", "temp", "legal name", "name", "school", "company"]);
function legalNameProblem(raw: string): string | null {
  const n = raw.trim().replace(/\s+/g, " ");
  if (!n) return "Enter the legal name, exactly as on the GST registration certificate";
  const letters = n.replace(/[^A-Za-z]/g, "");
  if (letters.length < 3) return "The legal name needs at least three letters";
  if (JUNK.has(n.toLowerCase()) || new Set(letters.toLowerCase()).size < 2) return "Enter the school's real legal name, as on the GST registration certificate";
  if (!/^[A-Za-z0-9 .,&()'\-/]+$/.test(n)) return "The legal name can use letters, digits, spaces and . , & ( ) ' - / only";
  return null;
}
const VPA = /^[A-Za-z0-9._-]{2,256}@[A-Za-z][A-Za-z0-9]{1,63}$/;
/** The ID as it is saved and compared: trimmed, the handle in lower case. */
const normVpa = (v: string) => {
  const t = v.trim();
  const at = t.lastIndexOf("@");
  return at > 0 ? `${t.slice(0, at)}@${t.slice(at + 1).toLowerCase()}` : t;
};

export default function FeeSettingsPage() {
  const qc = useQueryClient();
  const [toast, notify] = useToast();
  const get = (k: string) => () => api.getSetting(k).catch(() => null);
  const upiQ = useQuery({ queryKey: ["setting", "upi_settings"], queryFn: get("upi_settings") });
  const advQ = useQuery({ queryKey: ["setting", "advance_discount"], queryFn: get("advance_discount") });
  const gstQ = useQuery({ queryKey: ["setting", "gst_settings"], queryFn: get("gst_settings") });
  const [upi, setUpi] = useState<Upi>({ vpa: "", payee_name: "" });
  const [adv, setAdv] = useState<Advance>({ enabled: false, percent: "", last_date: "", heads: [], require_all: true });
  const [otherPct, setOtherPct] = useState(false);
  const feeHeads = useFeeHeads();
  const savedLast = String(((advQ.data?.value ?? {}) as { last_date?: string }).last_date ?? "");
  const [gst, setGst] = useState<Gst>({ enabled: false, gstin: "", legal_name: "", state: "", state_code: "" });
  // Verify VPA (Principal BUG-71) is always offered, and Save UPI needs a
  // changed UPI ID to pass it. With Razorpay set up on this server it asks
  // Razorpay whether the ID is active and whose it is; without, it checks the
  // ID's shape and that its handle is a UPI app's or bank's, and says only that
  // (it never calls a format-checked ID "active"). The API refuses to save one
  // that fails, whatever the screen did.
  const vpaCheckQ = useQuery({ queryKey: ["vpa-check-available"], queryFn: () => api.vpaCheckAvailable().catch(() => ({ available: false })), staleTime: Infinity });
  const verify = useMutation({
    mutationFn: (vpa: string) => {
      if (!VPA.test(vpa)) throw new Error("That does not look like a UPI ID (name@bank), e.g. schoolname@okaxis");
      return api.validateVpa(vpa);
    },
    onError: (e) => notify(e instanceof Error && !("error" in e) ? e.message : errText(e, "Could not check the UPI ID")),
  });
  const savedVpa = String(((upiQ.data?.value ?? {}) as Partial<Upi>).vpa ?? "").trim();
  const vpaNow = normVpa(upi.vpa);
  const vpaChanged = !!vpaNow && vpaNow !== normVpa(savedVpa);
  // The check counts only for the ID now in the box.
  const verified = verify.data && normVpa(verify.data.vpa) === vpaNow ? verify.data : null;
  useEffect(() => {
    const v = (upiQ.data?.value ?? {}) as Partial<Upi>;
    setUpi({ vpa: v.vpa ?? "", payee_name: v.payee_name ?? "" });
  }, [upiQ.data]);
  useEffect(() => {
    const v = (advQ.data?.value ?? {}) as { enabled?: boolean; percent?: number; last_date?: string; heads?: string[]; require_all?: boolean };
    setAdv({ enabled: !!v.enabled, percent: v.percent ? String(v.percent) : "", last_date: v.last_date ?? "", heads: v.heads ?? [], require_all: v.require_all !== false });
    setOtherPct(!!v.percent && !STANDARD_DISCOUNTS.includes(Number(v.percent)));
  }, [advQ.data]);
  useEffect(() => {
    const v = (gstQ.data?.value ?? {}) as Partial<Gst>;
    setGst({ enabled: !!v.enabled, gstin: v.gstin ?? "", legal_name: v.legal_name ?? "", state: v.state ?? "", state_code: v.state_code ?? "" });
  }, [gstQ.data]);

  const save = useMutation({
    mutationFn: async (which: "upi" | "adv" | "gst") => {
      if (which === "upi") {
        if (upi.vpa.trim() && !VPA.test(upi.vpa.trim())) throw new Error("That does not look like a UPI ID (name@bank), e.g. schoolname@okaxis");
        // A new UPI ID is verified before it is saved (BUG-71).
        if (vpaChanged && !verified) throw new Error("Press Verify VPA to check this UPI ID before saving it");
        if (vpaChanged && verified && !verified.valid) throw new Error("This UPI ID did not pass Verify VPA. Correct it before saving");
        return api.putSetting("upi_settings", { vpa: vpaNow, payee_name: upi.payee_name.trim() });
      }
      if (which === "adv") {
        const pct = Number(adv.percent);
        if (adv.enabled && !(pct > 0 && pct < 100)) throw new Error("Give a percentage between 0 and 100");
        // An offer cannot end before today; a date saved earlier is left alone (sheet round 9, BUG-38).
        if (adv.last_date && adv.last_date !== savedLast && adv.last_date < today()) throw new Error("The offer cannot end on a date that has already passed");
        return api.putSetting("advance_discount", {
          enabled: adv.enabled, percent: pct || 0, last_date: adv.last_date || null, require_all: adv.require_all,
          heads: adv.heads.map((h) => h.trim()).filter(Boolean),
        });
      }
      // As the API (app/setting_rules.py): switching GST on checks everything;
      // with it already on, a save is checked on the fields it changes.
      const was = (gstQ.data?.value ?? {}) as Partial<Gst>;
      const moved = (...keys: (keyof Gst)[]) => !was.enabled || keys.some((k) => String(gst[k] ?? "").trim().toUpperCase() !== String(was[k] ?? "").trim().toUpperCase());
      const idMoved = gst.enabled && moved("gstin", "state_code");
      if (idMoved && !GSTIN.test(gst.gstin.trim().toUpperCase())) throw new Error("That GSTIN is not in the 15-character format");
      if (idMoved && !gst.state_code) throw new Error("Choose the state the school is registered in");
      if (idMoved && gst.gstin.slice(0, 2) !== gst.state_code) throw new Error("The GSTIN's first two digits should be the state code");
      // The same rule the API applies: a real name, not blank or "test".
      const nameWhy = gst.enabled && moved("legal_name") ? legalNameProblem(gst.legal_name) : null;
      if (nameWhy) throw new Error(nameWhy);
      return api.putSetting("gst_settings", { ...gst, gstin: gst.gstin.trim().toUpperCase(), legal_name: gst.legal_name.trim() });
    },
    onSuccess: (_d, which) => {
      qc.invalidateQueries({ queryKey: ["setting"] });
      notify({ upi: "UPI saved", adv: "Advance payment discount saved", gst: "GST details saved" }[which]);
    },
    onError: (e) => notify(e instanceof Error && !("error" in e) ? e.message : errText(e, "Could not save")),
  });

  if (upiQ.isLoading || advQ.isLoading || gstQ.isLoading) return <Loading />;
  return (
    <div className="w-full space-y-5">
      <Heading title="Fee Settings" />

      <Panel title="UPI at the fee counter">
        {/* The test QR has a fixed side column; with an auto-width column its
            card took the row and squeezed the form to one word a line (sheet round 9, BUG-36). */}
        <div className="grid gap-5 xl:grid-cols-[minmax(0,1fr)_280px]">
          <div className="grid content-start gap-4 md:grid-cols-2">
            <Field label="School's UPI ID" hint="As on the school's bank account, e.g. schoolname@bank">
              <div className="flex gap-2">
                <input
                  value={upi.vpa}
                  onChange={(e) => { setUpi({ ...upi, vpa: e.target.value.replace(/\s+/g, "") }); verify.reset(); }}
                  maxLength={320}
                  placeholder="name@bank"
                  aria-invalid={!!verified && !verified.valid}
                  className={`${inp} min-w-0 ${verified ? (verified.valid ? "border-emerald-300" : "border-rose-300") : ""}`}
                />
                <button type="button" onClick={() => verify.mutate(vpaNow)} disabled={verify.isPending || !vpaNow} className="inline-flex shrink-0 items-center gap-1.5 rounded-xl border border-brand-200 bg-brand-50 px-3 text-sm font-semibold text-brand-700 transition hover:bg-brand-100 disabled:opacity-50">
                  <ShieldCheck className="h-4 w-4" /> {verify.isPending ? "Checking…" : "Verify VPA"}
                </button>
              </div>
              <VpaVerdict result={verified} />
              {!verified && vpaChanged && (
                <p className="mt-1 text-xs text-slate-500">
                  Press Verify VPA before saving a new UPI ID.{" "}
                  {vpaCheckQ.data?.available ? "It asks Razorpay whether the ID is active and whose it is." : "It checks the ID's form and that its handle is a UPI app's or bank's."}
                </p>
              )}
            </Field>
            <Field label="Name shown to the parent">
              <input value={upi.payee_name} onChange={(e) => setUpi({ ...upi, payee_name: e.target.value })} maxLength={60} placeholder="The school's name as the bank shows it" className={inp} />
            </Field>
            <div className="md:col-span-2">
              <button type="button" onClick={() => save.mutate("upi")} disabled={vpaChanged && !verified?.valid} title={vpaChanged && !verified?.valid ? "Verify the new UPI ID first" : undefined} className={`${btnPrimary} disabled:cursor-not-allowed disabled:opacity-50`}>Save UPI</button>
            </div>
          </div>
          {upiQ.data && (upiQ.data.value as Partial<Upi>)?.vpa && (
            <div className="max-w-sm xl:max-w-none">
              <p className="mb-1.5 text-sm font-semibold text-slate-700">Test QR</p>
              <UpiQr amount={1} note="Test payment of one rupee" size={150} stacked />
            </div>
          )}
        </div>
      </Panel>

      <Panel title="Discount for paying the year in advance">
        <label className="flex items-center gap-2 text-sm text-ink-800">
          <input type="checkbox" checked={adv.enabled} onChange={(e) => setAdv({ ...adv, enabled: e.target.checked })} /> Offer it at the fee counter
        </label>
        <div className="mt-3 grid gap-3 sm:grid-cols-3">
          <Field label="Discount (%)">
            <div className="flex gap-2">
              <select
                aria-label="Discount (%)"
                value={otherPct ? "other" : adv.percent}
                onChange={(e) => {
                  const v = e.target.value;
                  setOtherPct(v === "other");
                  setAdv({ ...adv, percent: v === "other" ? (STANDARD_DISCOUNTS.includes(Number(adv.percent)) ? "" : adv.percent) : v });
                }}
                className={`${inp} min-w-0 flex-1`}
              >
                <option value="">Choose…</option>
                {STANDARD_DISCOUNTS.map((p) => <option key={p} value={String(p)}>{p}%</option>)}
                <option value="other">Other</option>
              </select>
              {otherPct && (
                <span className="w-24 shrink-0">
                  <input type="number" min={0.5} max={99} step="0.5" value={adv.percent} onChange={(e) => setAdv({ ...adv, percent: e.target.value })} placeholder="e.g. 7.5" aria-label="Other discount (%)" className={inp} />
                </span>
              )}
            </div>
          </Field>
          <Field label="Offered until">
            <input type="date" min={today()} value={adv.last_date} onChange={(e) => setAdv({ ...adv, last_date: e.target.value })} className={inp} />
          </Field>
          <Field label="Only on these fees" hint="Blank for every fee.">
            <select
              value=""
              onChange={(e) => { const h = e.target.value; if (h && !adv.heads.includes(h)) setAdv({ ...adv, heads: [...adv.heads, h] }); }}
              className={inp}
            >
              <option value="">{feeHeads.isLoading ? "Loading…" : feeHeads.names.length ? "Add a fee…" : "No fee heads yet"}</option>
              {feeHeads.names.filter((h) => !adv.heads.includes(h)).map((h) => <option key={h} value={h}>{h}</option>)}
            </select>
            {adv.heads.length > 0 && (
              <span className="mt-2 flex flex-wrap gap-1.5">
                {adv.heads.map((h) => (
                  <span key={h} className="inline-flex items-center gap-1 rounded-lg bg-brand-50 px-2 py-1 text-xs font-medium text-brand-700">
                    {h}
                    <button type="button" onClick={(e) => { e.preventDefault(); setAdv({ ...adv, heads: adv.heads.filter((x) => x !== h) }); }} aria-label={`Remove ${h}`} className="text-brand-500 hover:text-brand-800">
                      <X className="h-3 w-3" />
                    </button>
                  </span>
                ))}
              </span>
            )}
          </Field>
        </div>
        <label className="mt-3 flex items-center gap-2 text-sm text-ink-800">
          <input type="checkbox" checked={adv.require_all} onChange={(e) => setAdv({ ...adv, require_all: e.target.checked })} /> Only when every remaining instalment is paid together
        </label>
        <p className="mt-2 text-xs text-slate-500">Applies to a student&apos;s instalments that are wholly unpaid and not yet due. The discount is recorded on each invoice.</p>
        <div className="mt-3">
          <button type="button" onClick={() => save.mutate("adv")} className={btnPrimary}>Save discount</button>
        </div>
      </Panel>

      <Panel title="GST on fee invoices">
        <label className="flex items-center gap-2 text-sm text-ink-800">
          <input type="checkbox" checked={gst.enabled} onChange={(e) => setGst({ ...gst, enabled: e.target.checked })} /> The school is registered for GST
        </label>
        <div className="mt-3 grid gap-3 sm:grid-cols-3">
          <Field label={gst.enabled ? "GSTIN *" : "GSTIN"}>
            <input value={gst.gstin} onChange={(e) => setGst({ ...gst, gstin: e.target.value.toUpperCase().slice(0, 15) })} placeholder="29ABCDE1234F1Z5" className={inp} />
          </Field>
          <Field label={gst.enabled ? "Legal name *" : "Legal name"} hint="Exactly as on the GST registration certificate.">
            <input value={gst.legal_name} onChange={(e) => setGst({ ...gst, legal_name: e.target.value })} maxLength={120} className={inp} />
          </Field>
          <Field label={gst.enabled ? "State *" : "State"}>
            <select value={gst.state_code} onChange={(e) => setGst({ ...gst, state_code: e.target.value, state: STATES.find(([c]) => c === e.target.value)?.[1] ?? "" })} className={inp}>
              <option value="">Choose…</option>
              {STATES.map(([c, n]) => (
                <option key={c} value={c}>
                  {c} {n}
                </option>
              ))}
            </select>
          </Field>
        </div>
        <p className="mt-2 text-xs text-slate-500">
          Tuition and most school services are exempt; GST applies to the fee heads marked taxable (with their rate and HSN / SAC code) in Fee Structure. Tax
          invoices then show the GSTIN and CGST / SGST, and Fees &gt; GST Report gives the return figures.
        </p>
        <div className="mt-3">
          <button type="button" onClick={() => save.mutate("gst")} className={btnPrimary}>Save GST</button>
        </div>
      </Panel>
      <Toast message={toast} />
    </div>
  );
}

type VpaResult = Awaited<ReturnType<typeof api.validateVpa>>;

/** What Verify VPA found, in words that claim no more than was checked. */
function VpaVerdict({ result }: { result: VpaResult | null }) {
  if (!result) return null;
  const by = result.provider ? ` (@${result.handle} is ${result.provider})` : "";
  if (result.checked === "razorpay" && result.active && result.valid) {
    return (
      <p role="status" className="mt-1.5 flex items-start gap-1.5 text-xs font-medium text-emerald-700">
        <CircleCheck className="mt-px h-3.5 w-3.5 shrink-0" />
        <span>Verified with Razorpay: an active UPI ID{result.customer_name ? `, registered to ${result.customer_name}` : ""}. Check that this is the school&apos;s account.</span>
      </p>
    );
  }
  if (result.checked === "razorpay" && !result.active) {
    return (
      <p role="alert" className="mt-1.5 flex items-start gap-1.5 text-xs font-medium text-rose-600">
        <CircleAlert className="mt-px h-3.5 w-3.5 shrink-0" />
        <span>Not verified: Razorpay found no active UPI ID {result.vpa}. Check it with the school&apos;s bank.</span>
      </p>
    );
  }
  if (result.valid) {
    return (
      <p role="status" className="mt-1.5 flex items-start gap-1.5 text-xs font-medium text-emerald-700">
        <CircleCheck className="mt-px h-3.5 w-3.5 shrink-0" />
        <span>
          Format verified{by}. This checks the ID&apos;s form and its bank handle, not that the account is active: after saving, pay the one-rupee test QR
          beside to be sure it reaches the school.
        </span>
      </p>
    );
  }
  return (
    <p role="alert" className="mt-1.5 flex items-start gap-1.5 text-xs font-medium text-rose-600">
      <CircleAlert className="mt-px h-3.5 w-3.5 shrink-0" />
      <span>Not verified: {result.problem ?? "this UPI ID did not pass the check."}</span>
    </p>
  );
}
