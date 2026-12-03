"use client";

/**
 * Setup → Fee Plans.
 *
 * A fee plan (REGULAR, CONCESSION, SCHOLARSHIP…) is the label picked as the
 * student's "Fee Plan" on New Admission and Student Upload (`useFeePlanNames`
 * in lib/fees.ts reads this document). It is recorded on the student; what the
 * school actually bills is priced in Setup → Fee Structure & Concessions.
 *
 * This screen used to be "Fee Heads": a second, separate list of heads with
 * amounts, class mapping, discounts, a late fee and a list of "rules" — all
 * saved into this document and read by nothing, so none of it ever reached an
 * invoice. Only the plan list was real, and it is all that is left.
 */

import { useMemo, useState } from "react";
import Link from "@principal/link";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "@skolar/api";
import { Loader2, Pencil, Plus, Save, Tags, Trash2, X } from "lucide-react";
import { BulkActionBar, BulkDeleteButton, BulkDeleteDialog, SelectCheckbox, useBulkSelection } from "@skolar/ui";
import { Card, PageHeader } from "@principal/components/ui";
import { ConfirmModal } from "@principal/components/actions";
import { DEFAULT_FEE_PLANS } from "@principal/lib/fees";

const KEY = "fee_setup_config";
const inp =
  "w-full rounded-xl border border-slate-200 px-3.5 py-2.5 text-sm text-ink-800 outline-none placeholder:text-slate-400 focus:border-brand-500 focus:ring-2 focus:ring-brand-100";

/** Older documents also carry heads/discountPct on a plan; they are kept as-is. */
type FeePlan = { id: number; name: string; description?: string } & Record<string, unknown>;
type Doc = { plans?: FeePlan[] } & Record<string, unknown>;

export default function FeePlansPage() {
  const qc = useQueryClient();
  const q = useQuery({ queryKey: ["setting", KEY], queryFn: () => api.getSetting<Doc>(KEY) });
  const doc = useMemo<Doc>(() => (q.data?.value as Doc | undefined) ?? {}, [q.data]);
  const plans = useMemo(() => (Array.isArray(doc.plans) ? doc.plans : []), [doc]);

  const save = useMutation({
    // The rest of the document is written back untouched.
    mutationFn: (next: FeePlan[]) => api.putSetting(KEY, { ...doc, plans: next }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ["setting", KEY] }),
  });

  const [name, setName] = useState("");
  const [description, setDescription] = useState("");
  const [error, setError] = useState("");
  const [confirmDel, setConfirmDel] = useState<FeePlan | null>(null);
  // Edit loads a plan into the form beside the list; select-all deletes
  // several at once (sheet round 9, BUG-34: the list offered only Delete).
  const [editing, setEditing] = useState<FeePlan | null>(null);
  const sel = useBulkSelection(plans.map((p) => String(p.id)), "fee-plans");
  const [bulkOpen, setBulkOpen] = useState(false);

  function startEdit(p: FeePlan) {
    setEditing(p); setName(p.name); setDescription(p.description ?? ""); setError("");
  }
  function cancelEdit() {
    setEditing(null); setName(""); setDescription(""); setError("");
  }

  function add(e: React.FormEvent) {
    e.preventDefault();
    const clean = name.trim().toUpperCase();
    if (!clean) return setError("Plan name is required.");
    if (plans.some((p) => p.name === clean && p.id !== editing?.id)) return setError(`Plan "${clean}" already exists.`);
    if (editing) {
      // The rest of an older plan's fields are kept as they were.
      save.mutate(plans.map((p) => (p.id === editing.id ? { ...p, name: clean, description: description.trim() || undefined } : p)), {
        onSuccess: cancelEdit,
      });
      return;
    }
    const id = Math.max(0, ...plans.map((p) => Number(p.id) || 0)) + 1;
    save.mutate([...plans, { id, name: clean, description: description.trim() || undefined }], {
      onSuccess: () => { setName(""); setDescription(""); setError(""); },
    });
  }

  return (
    <>
      <PageHeader
        title="Instalment Plans"
      />

      <div className="grid gap-6 xl:grid-cols-[minmax(0,1fr)_340px]">
        <Card>
          {q.isLoading ? (
            <p className="py-8 text-center text-sm text-slate-400">Loading fee plans…</p>
          ) : q.isError ? (
            <p className="py-8 text-center text-sm text-rose-600">Could not load the fee plans. Reload to try again.</p>
          ) : plans.length === 0 ? (
            <p className="py-8 text-center text-sm text-slate-400">
              No plans of your own yet — {DEFAULT_FEE_PLANS.join(" and ")} are offered by default.
            </p>
          ) : (
            <>
            <div className="flex items-center gap-3 border-b border-slate-100 pb-3">
              <SelectCheckbox checked={sel.pageState === "all"} indeterminate={sel.pageState === "some"} onChange={sel.togglePage} label="Select every fee plan" />
              <span className="text-xs font-semibold uppercase tracking-wide text-slate-400">Select all</span>
            </div>
            {sel.count(plans.length) > 0 && (
              <div className="mt-3">
                <BulkActionBar selection={sel} total={plans.length} noun="plans">
                  <BulkDeleteButton onClick={() => setBulkOpen(true)} />
                </BulkActionBar>
              </div>
            )}
            <ul className="divide-y divide-slate-100">
              {plans.map((p) => (
                <li key={p.id} className={`flex items-center gap-3 py-3 ${editing?.id === p.id ? "bg-brand-50/50" : ""}`}>
                  <SelectCheckbox checked={sel.isSelected(String(p.id))} onChange={() => sel.toggle(String(p.id))} label={`Select ${p.name}`} />
                  <span className="grid h-9 w-9 shrink-0 place-items-center rounded-lg bg-brand-50 text-brand-600"><Tags className="h-4 w-4" /></span>
                  <div className="min-w-0 flex-1">
                    <p className="font-semibold text-ink-800">{p.name}</p>
                    {p.description && <p className="truncate text-xs text-slate-500">{p.description}</p>}
                  </div>
                  <button data-feedback="off" onClick={() => startEdit(p)} aria-label={`Edit plan ${p.name}`} title="Edit" className="grid h-8 w-8 place-items-center rounded-lg text-slate-400 transition hover:bg-brand-50 hover:text-brand-600"><Pencil className="h-4 w-4" /></button>
                  <button data-feedback="off" onClick={() => setConfirmDel(p)} aria-label={`Delete plan ${p.name}`} title="Delete" className="grid h-8 w-8 place-items-center rounded-lg text-slate-400 transition hover:bg-red-50 hover:text-red-600"><Trash2 className="h-4 w-4" /></button>
                </li>
              ))}
            </ul>
            </>
          )}
          <p className="mt-4 rounded-xl bg-slate-50 px-4 py-3 text-xs text-slate-500">
            A plan is recorded on each student. Amounts, instalments, late fees and concessions are set in{" "}
            <Link href="/setup/fee-structure" className="font-semibold text-brand-700 hover:underline">Fee Structure &amp; Concessions</Link>,
            which is what invoices are generated from.
          </p>
        </Card>

        <Card>
          <div className="mb-3 flex items-center justify-between">
            <h3 className="text-sm font-bold text-ink-900">{editing ? `Edit ${editing.name}` : "Add a plan"}</h3>
            {editing && <button type="button" onClick={cancelEdit} className="inline-flex items-center gap-1 text-xs font-semibold text-slate-500 hover:text-slate-700"><X className="h-3.5 w-3.5" /> Cancel</button>}
          </div>
          {editing && <p className="mb-3 text-xs text-slate-500">Renaming a plan does not change students already on it: their record keeps the old name.</p>}
          <form onSubmit={add} className="space-y-3">
            <div>
              <label className="mb-1.5 block text-xs font-medium text-slate-500">Plan name <span className="text-red-500">*</span></label>
              <input value={name} onChange={(e) => { setName(e.target.value); setError(""); }} placeholder="e.g. SCHOLARSHIP" className={inp} />
            </div>
            <div>
              <label className="mb-1.5 block text-xs font-medium text-slate-500">Description</label>
              <input value={description} onChange={(e) => setDescription(e.target.value)} placeholder="Who this plan is for" className={inp} />
            </div>
            {error && <p role="alert" className="text-sm font-medium text-red-600">{error}</p>}
            {save.isError && <p role="alert" className="text-sm font-medium text-red-600">Could not save. Please try again.</p>}
            <button type="submit" disabled={save.isPending || q.isLoading || q.isError} className="inline-flex h-11 w-full items-center justify-center gap-2 rounded-xl bg-gradient-to-r from-accent-400 to-accent-500 px-5 text-sm font-semibold text-white transition hover:brightness-95 disabled:opacity-60">
              {save.isPending ? <Loader2 className="h-4 w-4 animate-spin" /> : editing ? <Save className="h-4 w-4" /> : <Plus className="h-4 w-4" />} {editing ? "Save Plan" : "Add Plan"}
            </button>
          </form>
        </Card>
      </div>

      {bulkOpen && (
        <BulkDeleteDialog
          count={sel.count(plans.length)}
          noun="fee plans"
          consequence="Students already on a plan keep its name on their record."
          allMatching={sel.allMatching}
          busy={save.isPending}
          onCancel={() => setBulkOpen(false)}
          onConfirm={() => {
            const gone = new Set(sel.allMatching ? plans.map((p) => String(p.id)) : sel.ids);
            save.mutate(plans.filter((p) => !gone.has(String(p.id))), { onSuccess: () => { sel.clear(); setBulkOpen(false); if (editing && gone.has(String(editing.id))) cancelEdit(); } });
          }}
        />
      )}

      {confirmDel && (
        <ConfirmModal
          title="Delete fee plan"
          message={<>Remove plan <span className="font-semibold text-ink-800">{confirmDel.name}</span>? Students already on it keep the name on their record.</>}
          confirmLabel="Delete"
          tone="danger"
          onClose={() => setConfirmDel(null)}
          onConfirm={() => { save.mutate(plans.filter((x) => x.id !== confirmDel.id)); setConfirmDel(null); }}
        />
      )}
    </>
  );
}
