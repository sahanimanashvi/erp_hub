"use client";

import { useState } from "react";
import Link from "@principal/link";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { api, type LedgerAccountType, type TallyImportResult } from "@skolar/api";
import { CheckCircle2, FileUp, TriangleAlert } from "lucide-react";
import { btnGhost, btnPrimary, errText, fmtDay, Heading, money, Panel, Select, TYPE_LABEL, VOUCHER_LABEL } from "@principal/lib/ledger-ui";

/**
 * Import from Tally: read a Tally XML export (Gateway of Tally > Export > Masters and / or Day Book, format XML),
 * preview what it holds, then bring it into the books. Ledgers the school does not have become accounts, typed by
 * their Tally group; vouchers become entries. Vouchers already imported are skipped, so importing the same file
 * twice is safe. Unbalanced vouchers are listed and left out.
 */

/** Tally often writes its exports as UTF-16; read the byte-order mark rather than assume UTF-8. */
async function readXml(file: File): Promise<string> {
  const buf = new Uint8Array(await file.arrayBuffer());
  const enc = buf[0] === 0xff && buf[1] === 0xfe ? "utf-16le" : buf[0] === 0xfe && buf[1] === 0xff ? "utf-16be" : "utf-8";
  return new TextDecoder(enc).decode(buf);
}

export default function TallyImportPage() {
  const qc = useQueryClient();
  const [file, setFile] = useState<File | null>(null);
  const [xml, setXml] = useState("");
  const [types, setTypes] = useState<Record<string, string>>({});
  const [preview, setPreview] = useState<TallyImportResult | null>(null);
  const [done, setDone] = useState<TallyImportResult | null>(null);
  const [err, setErr] = useState("");

  const run = useMutation({
    mutationFn: (commit: boolean) => api.importTally(xml, commit, types),
    onSuccess: (r) => {
      setErr("");
      if (r.committed) {
        setDone(r);
        setPreview(null);
        qc.invalidateQueries({ queryKey: ["ledger"] });
      } else setPreview(r);
    },
    onError: (e) => setErr(errText(e, "Could not read the file")),
  });

  const pick = async (f: File | null) => {
    setFile(f);
    setPreview(null);
    setDone(null);
    setErr("");
    setTypes({});
    if (!f) return;
    if (f.size > 30 * 1024 * 1024) return setErr("The file is over 30 MB. Export a shorter period from Tally.");
    setXml(await readXml(f));
  };
  const missing = preview?.needs_type.filter((n) => !types[n]) ?? [];

  return (
    <div className="w-full space-y-5">
      <Heading title="Import from Tally" />
      <Panel title="1. Choose the export">
        <ol className="mb-4 list-decimal space-y-1 pl-5 text-sm text-slate-600">
          <li>In Tally, go to Gateway of Tally, then Export (Alt+E).</li>
          <li>Export Masters (for ledgers and opening balances) and the Day Book (for vouchers), with the format set to XML.</li>
          <li>Choose each file here. Masters first, then the Day Book.</li>
        </ol>
        <label className="flex cursor-pointer flex-col items-center gap-2 rounded-2xl border-2 border-dashed border-slate-200 px-6 py-8 text-center hover:border-brand-300">
          <FileUp className="h-8 w-8 text-brand-500" />
          <span className="text-sm font-semibold text-ink-900">{file ? file.name : "Choose a Tally .xml file"}</span>
          <span className="text-xs text-slate-400">{file ? `${(file.size / 1024).toFixed(0)} KB` : "Up to 30 MB"}</span>
          <input type="file" accept=".xml,text/xml,application/xml" className="sr-only" onChange={(e) => pick(e.target.files?.[0] ?? null)} />
        </label>
        <div className="mt-4 flex justify-end">
          <button type="button" disabled={!xml || run.isPending} onClick={() => run.mutate(false)} className={btnPrimary}>
            {run.isPending && !preview ? "Reading…" : "Preview"}
          </button>
        </div>
        {err && <p className="mt-3 rounded-xl bg-rose-50 px-3 py-2 text-sm text-rose-700">{err}</p>}
      </Panel>

      {preview && (
        <Panel title="2. Check what will be imported">
          <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
            {[
              ["Vouchers to import", String(preview.vouchers_to_import)],
              ["Total amount", money(preview.total)],
              ["Period", preview.from ? `${fmtDay(preview.from)} to ${fmtDay(preview.to)}` : "—"],
              ["Already imported", String(preview.already_imported)],
            ].map(([k, v]) => (
              <div key={k} className="rounded-xl bg-slate-50 px-4 py-3">
                <p className="text-xs text-slate-500">{k}</p>
                <p className="mt-0.5 text-lg font-bold text-ink-900">{v}</p>
              </div>
            ))}
          </div>
          {preview.vouchers_to_import > 0 && (
            <p className="mt-3 text-sm text-slate-600">
              {(Object.entries(preview.by_type) as Array<[keyof typeof VOUCHER_LABEL, number]>)
                .filter(([, n]) => n)
                .map(([t, n]) => `${n} ${VOUCHER_LABEL[t].toLowerCase()}`)
                .join(", ")}
            </p>
          )}

          {preview.accounts_to_create.length > 0 && (
            <div className="mt-5">
              <h3 className="mb-2 text-sm font-bold text-ink-900">{preview.accounts_to_create.length} new account{preview.accounts_to_create.length === 1 ? "" : "s"}</h3>
              <div className="overflow-x-auto">
                <table className="w-full min-w-[640px] text-sm">
                  <thead>
                    <tr className="bg-slate-50 text-left text-xs font-semibold text-slate-500">
                      <th className="rounded-l-xl px-3 py-2.5">Tally ledger</th>
                      <th className="px-3 py-2.5">Tally group</th>
                      <th className="px-3 py-2.5 text-right">Opening</th>
                      <th className="rounded-r-xl px-3 py-2.5">Type here</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {preview.accounts_to_create.map((a) => (
                      <tr key={a.name}>
                        <td className="px-3 py-2 font-medium text-ink-900">{a.name}</td>
                        <td className="px-3 py-2 text-slate-500">{a.tally_group ?? "—"}</td>
                        <td className="px-3 py-2 text-right tabular-nums">{a.opening ? `${money(Math.abs(a.opening))} ${a.opening < 0 ? "Dr" : "Cr"}` : "—"}</td>
                        <td className="px-3 py-2">
                          {a.guessed ? (
                            <span className="text-ink-700">
                              {TYPE_LABEL[a.acc_type as LedgerAccountType]}
                              {a.is_cash_bank && " (cash / bank)"}
                            </span>
                          ) : (
                            <Select value={types[a.name] ?? ""} onChange={(v) => setTypes({ ...types, [a.name]: v })} className="w-48">
                              <option value="">Choose a type…</option>
                              {(Object.keys(TYPE_LABEL) as LedgerAccountType[]).map((t) => (
                                <option key={t} value={t}>
                                  {TYPE_LABEL[t]}
                                </option>
                              ))}
                            </Select>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          {preview.problem_count > 0 && (
            <div className="mt-5 rounded-xl bg-amber-50 px-4 py-3 text-sm text-amber-800">
              <p className="flex items-center gap-2 font-semibold">
                <TriangleAlert className="h-4 w-4" /> {preview.problem_count} voucher{preview.problem_count === 1 ? "" : "s"} will be left out
              </p>
              <ul className="mt-1 list-disc pl-6">
                {preview.problems.map((p) => (
                  <li key={p}>{p}</li>
                ))}
              </ul>
            </div>
          )}

          <div className="mt-5 flex flex-wrap items-center justify-end gap-3">
            {missing.length > 0 && <span className="text-sm text-rose-600">Choose a type for {missing.length} account{missing.length === 1 ? "" : "s"}</span>}
            <button type="button" onClick={() => setPreview(null)} className={btnGhost}>
              Cancel
            </button>
            <button
              type="button"
              disabled={run.isPending || missing.length > 0 || (preview.vouchers_to_import === 0 && preview.accounts_to_create.length === 0)}
              onClick={() => run.mutate(true)}
              className={btnPrimary}
            >
              {run.isPending ? "Importing…" : `Import ${preview.vouchers_to_import} voucher${preview.vouchers_to_import === 1 ? "" : "s"}`}
            </button>
          </div>
        </Panel>
      )}

      {done && (
        <Panel>
          <p className="flex items-center gap-2 text-sm font-semibold text-emerald-700">
            <CheckCircle2 className="h-5 w-5" /> Imported {done.vouchers_to_import} voucher{done.vouchers_to_import === 1 ? "" : "s"} and {done.accounts_to_create.length} account
            {done.accounts_to_create.length === 1 ? "" : "s"}.
          </p>
          <div className="mt-3 flex gap-2">
            <Link href="/finance/vouchers" className={btnGhost}>
              See the vouchers
            </Link>
            <Link href="/finance/trial-balance" className={btnGhost}>
              Trial Balance
            </Link>
          </div>
        </Panel>
      )}
    </div>
  );
}
