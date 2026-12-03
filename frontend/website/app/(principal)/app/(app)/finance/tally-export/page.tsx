"use client";

import { useEffect, useState } from "react";
import Link from "@principal/link";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "@skolar/api";
import { Download, FileDown } from "lucide-react";
import { btnGhost, btnPrimary, errText, Field, fyStart, Heading, inp, money, Panel, today } from "@principal/lib/ledger-ui";

function save(name: string, xml: string) {
  const url = URL.createObjectURL(new Blob([xml], { type: "application/xml" }));
  const a = document.createElement("a");
  a.href = url;
  a.download = name;
  a.click();
  URL.revokeObjectURL(url);
}

/** One space between words, none at the ends: Tally matches the company by name. */
const tidy = (s: string) => s.trim().replace(/\s+/g, " ");

/**
 * Export to Tally: the books as two Tally XML files, the masters (every account under its Tally group, with its
 * opening balance) and the vouchers of a period, to load in Tally through Gateway of Tally > Import Data. Entries that
 * came from Tally are left out, so nothing is posted twice.
 *
 * The period is counted first, and an empty one is not prepared (Principal BUG-92). The company the files import into
 * is named in them, so it is confirmed before anything is downloaded, and the last name used is offered again from the
 * school's settings (BUG-93): a misspelt name imports into the wrong company, or none.
 */
export default function TallyExportPage() {
  const qc = useQueryClient();
  const [f, setF] = useState({ from: fyStart(), to: today(), company: "", includeTally: false });
  const [confirmed, setConfirmed] = useState(false);
  const savedQ = useQuery({ queryKey: ["setting", "tally_export"], queryFn: () => api.getSetting<{ company?: string }>("tally_export").catch(() => null) });
  const lastCompany = tidy(savedQ.data?.value?.company ?? "");
  useEffect(() => { if (lastCompany) setF((p) => (p.company ? p : { ...p, company: lastCompany })); }, [lastCompany]);

  const rangeOk = !!f.from && !!f.to && f.from <= f.to;
  const countQ = useQuery({
    queryKey: ["ledger-entries-count", f.from, f.to],
    queryFn: () => api.journalEntries({ from: f.from, to: f.to, limit: 1 }),
    enabled: rangeOk,
  });
  const inPeriod = countQ.data?.total ?? null;

  const run = useMutation({
    mutationFn: () => api.exportTally(f.from, f.to, tidy(f.company) || undefined, f.includeTally),
    onSuccess: () => setConfirmed(false),
  });
  const keep = useMutation({
    // Remembered for the next export, so the name is chosen once, not retyped.
    mutationFn: (company: string) => api.putSetting("tally_export", { company }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ["setting", "tally_export"] }),
  });
  const r = run.data;
  const company = tidy(f.company);
  const download = (name: string, xml: string) => {
    if (company && company !== lastCompany) keep.mutate(company);
    save(name, xml);
  };

  return (
    <div className="w-full space-y-5">
      <Heading title="Export to Tally" />
      <Panel>
        <div className="grid gap-3 sm:grid-cols-4">
          <Field label="From"><input type="date" value={f.from} max={f.to || undefined} onChange={(e) => { setF({ ...f, from: e.target.value }); run.reset(); }} className={inp} /></Field>
          <Field label="To"><input type="date" value={f.to} min={f.from || undefined} onChange={(e) => { setF({ ...f, to: e.target.value }); run.reset(); }} className={inp} /></Field>
          <div className="sm:col-span-2">
            <Field label="Company name in Tally" hint={lastCompany && company !== lastCompany ? `Last export went to "${lastCompany}". Check the spelling against Tally.` : "Exactly as it appears in Tally; blank imports into the company that is open"}>
              <input value={f.company} onChange={(e) => { setF({ ...f, company: e.target.value }); setConfirmed(false); }} maxLength={120} className={inp} />
            </Field>
          </div>
        </div>
        <label className="mt-3 flex items-center gap-2 text-sm text-ink-800"><input type="checkbox" checked={f.includeTally} onChange={(e) => { setF({ ...f, includeTally: e.target.checked }); run.reset(); }} /> Include entries that were imported from Tally</label>
        <p className="mt-3 text-sm text-slate-600">
          {!rangeOk ? "Pick a From date on or before the To date."
            : countQ.isLoading ? "Counting the vouchers in this period…"
            : inPeriod === 0 ? "There are no vouchers between these dates, so there is nothing to export."
            : inPeriod != null ? `${inPeriod} voucher${inPeriod === 1 ? "" : "s"} in this period.` : ""}
        </p>
        <div className="mt-4 flex justify-end">
          <button type="button" disabled={!rangeOk || !inPeriod || run.isPending} onClick={() => run.mutate()} className={btnPrimary}><FileDown className="h-4 w-4" /> Prepare the files</button>
        </div>
        {run.isError && <p className="mt-3 rounded-xl bg-rose-50 px-3 py-2 text-sm text-rose-700">{errText(run.error, "Could not prepare the export")}</p>}
      </Panel>
      {r && (
        <Panel title="Ready">
          {r.vouchers === 0 ? (
            <p className="rounded-xl bg-amber-50 px-3 py-2 text-sm text-amber-800">
              Every voucher in this period came from Tally, so there is nothing new to send. Tick &quot;Include entries that were imported from Tally&quot; only to send them back.
            </p>
          ) : (
            <>
              <p className="text-sm text-slate-600">{r.ledgers} accounts and {r.vouchers} voucher{r.vouchers === 1 ? "" : "s"} from {r.from} to {r.to}, worth {money(r.total)} in debits.</p>
              <label className="mt-4 flex items-start gap-2 rounded-xl border border-amber-200 bg-amber-50 px-3 py-2.5 text-sm text-amber-900">
                <input type="checkbox" checked={confirmed} onChange={(e) => setConfirmed(e.target.checked)} className="mt-0.5" />
                <span>
                  {company
                    ? <>These files import into the Tally company named <b>&quot;{company}&quot;</b>. I have checked it is spelt exactly as in Tally.</>
                    : <>No company is named, so these files import into whichever company is open in Tally. I will open the right one first.</>}
                </span>
              </label>
              <div className="mt-4 flex flex-wrap gap-2">
                <button type="button" disabled={!confirmed} onClick={() => download(r.masters_file, r.masters_xml)} className={btnGhost}><Download className="h-4 w-4" /> 1. Masters ({r.ledgers})</button>
                <button type="button" disabled={!confirmed || !r.vouchers} onClick={() => download(r.vouchers_file, r.vouchers_xml)} className={btnGhost}><Download className="h-4 w-4" /> 2. Vouchers ({r.vouchers})</button>
              </div>
              <ol className="mt-4 list-decimal space-y-1 pl-5 text-sm text-slate-600">
                <li>In Tally, open the company, then Gateway of Tally &gt; Import Data &gt; Masters, and choose the masters file.</li>
                <li>Then Import Data &gt; Vouchers, and choose the vouchers file.</li>
                <li>Accounts already in Tally are matched by name; check the Day Book in Tally against the one here.</li>
              </ol>
            </>
          )}
          <p className="mt-3 text-xs text-slate-500">Bringing Tally&apos;s books in instead? <Link href="/finance/tally-import" className="font-semibold text-brand-700 hover:underline">Import from Tally</Link>.</p>
        </Panel>
      )}
    </div>
  );
}
