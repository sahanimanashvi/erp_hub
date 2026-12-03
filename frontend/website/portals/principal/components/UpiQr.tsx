"use client";

import { useMemo } from "react";
import Link from "@principal/link";
import { useQuery } from "@tanstack/react-query";
import { api } from "@skolar/api";
import qrcode from "qrcode-generator";
import { Info } from "lucide-react";

/**
 * A UPI QR for the exact amount, shown at the fee counter when the mode is UPI: the parent scans it with any UPI
 * app and the amount and the school are filled in. The school's UPI ID comes from Fees > Fee Settings. The QR only
 * asks for the payment; the cashier records it once the parent shows it went through, with the UTR as reference.
 */

type UpiSettings = { vpa?: string; payee_name?: string };

export function upiUri(vpa: string, payee: string, amount: number, note: string): string {
  const q = [
    `pa=${encodeURIComponent(vpa)}`,
    `pn=${encodeURIComponent(payee)}`,
    `am=${amount.toFixed(2)}`,
    "cu=INR",
    `tn=${encodeURIComponent(note.slice(0, 60))}`,
  ];
  return `upi://pay?${q.join("&")}`;
}

export function UpiQr({ amount, note, size = 200, stacked = false }: { amount: number; note: string; size?: number; stacked?: boolean }) {
  const q = useQuery({ queryKey: ["setting", "upi_settings"], queryFn: () => api.getSetting("upi_settings").catch(() => null) });
  const s = (q.data?.value ?? {}) as UpiSettings;
  const svg = useMemo(() => {
    if (!s.vpa || !(amount > 0)) return "";
    const code = qrcode(0, "M");
    code.addData(upiUri(s.vpa, s.payee_name || "School", amount, note));
    code.make();
    return code.createSvgTag({ cellSize: 4, margin: 2, scalable: true });
  }, [s.vpa, s.payee_name, amount, note]);

  if (q.isLoading) return null;
  if (!s.vpa) {
    return (
      <p className="flex gap-2 rounded-xl bg-amber-50 px-3 py-2 text-sm text-amber-800">
        <Info className="mt-0.5 h-4 w-4 shrink-0" />
        <span>
          Add the school&apos;s UPI ID in{" "}
          <Link href="/fees/settings" className="font-semibold underline">
            Fee Settings
          </Link>{" "}
          to show a QR the parent can scan.
        </span>
      </p>
    );
  }
  return (
    // `stacked`: the QR above its words, for a narrow side column (Fee Settings,
    // where the side-by-side card squeezed the form to one word a line: sheet round 9, BUG-36).
    <div className={`rounded-xl border border-slate-200 bg-white p-4 ${stacked ? "flex flex-col items-center gap-3 text-center" : "flex flex-wrap items-center gap-4"}`}>
      <div style={{ width: size, height: size }} className="shrink-0" aria-label={`UPI QR for ₹${amount}`} role="img" dangerouslySetInnerHTML={{ __html: svg }} />
      <div className={`min-w-0 text-sm text-slate-600 ${stacked ? "" : "flex-1 basis-56"}`}>
        <p className="text-base font-bold text-ink-900">Scan to pay ₹{amount.toLocaleString("en-IN", { minimumFractionDigits: 2 })}</p>
        <p className="break-words">
          To {s.payee_name || "the school"} · {s.vpa}
        </p>
        <p className="mt-2 text-xs text-slate-500">Any UPI app. Record the payment once it shows as successful on the parent&apos;s phone, with the UTR number as the reference.</p>
      </div>
    </div>
  );
}
