"use client";

import { useMemo, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api, type ParentLoginCreated } from "@skolar/api";
import { ChevronDown, Search as SearchIcon, KeyRound, UserPlus, RotateCcw } from "lucide-react";
import { ConfirmModal, Toast, useToast } from "@principal/components/actions";
import { PageTitle } from "@principal/components/shell/PageTitle";
import { compareClasses } from "@principal/lib/class-order";

const inp =
  "w-full rounded-xl border border-slate-200 px-3.5 py-2.5 text-sm text-ink-800 outline-none placeholder:text-slate-400 focus:border-brand-500 focus:ring-2 focus:ring-brand-100";

const SEARCH_BY = ["Student Phone", "Class Filter"] as const;
type SearchBy = (typeof SEARCH_BY)[number];

// Which rows the results show. "without" is what the old Create Parent Login
// screen was for: the families still waiting for a login.
const SHOW = [
  { id: "all", label: "All" },
  { id: "without", label: "Without a login" },
  { id: "active", label: "Active" },
  { id: "disabled", label: "Disabled" },
] as const;
export type ParentLoginShow = (typeof SHOW)[number]["id"];

function Radio({ label, checked, onChange }: { label: string; checked: boolean; onChange: () => void }) {
  return (
    <label className="inline-flex cursor-pointer items-center gap-2 text-sm font-medium text-slate-700">
      <span className={`grid h-5 w-5 place-items-center rounded-full border-2 transition ${checked ? "border-emerald-500" : "border-slate-300"}`}>
        {checked && <span className="h-2.5 w-2.5 rounded-full bg-emerald-500" />}
      </span>
      <input type="radio" checked={checked} onChange={onChange} className="sr-only" />
      {label}
    </label>
  );
}

/**
 * Students > Parent Logins (/mobile-app/parent-login-manage).
 *
 * This used to be two sidebar screens over the same search, Create Parent Login
 * and Parent Login Manage, one showing Create on every row and the other Reset /
 * Disable. They are one now: a family without a login gets Create Login on its
 * row, a family with one gets Reset and Enable / Disable. The old
 * /mobile-app/create-parent-login address still opens this screen, filtered to
 * the families without a login.
 *
 * Both screens used to search the student roster and then change a React `Set`:
 * "Create Login" invented a username like `P-ADM-2026-14`, announced success and
 * provisioned nothing, and "Disable" greyed a badge that came back on reload. A
 * school that handed those usernames to parents handed out nothing.
 *
 * They read and write /api/erp/parent-logins now, which provisions a real
 * account, links it to the guardian and gives the family an active membership of
 * the school — and refuses a second login for a family that already has one.
 */
export function ParentLoginSearch({ heading, initialShow = "all" }: { heading: string; initialShow?: ParentLoginShow }) {
  const [toast, notify] = useToast();
  const [show, setShow] = useState<ParentLoginShow>(initialShow);
  const qc = useQueryClient();
  const [searchBy, setSearchBy] = useState<SearchBy>("Student Phone");
  const [phone, setPhone] = useState("");
  const [klass, setKlass] = useState("");
  const [submitted, setSubmitted] = useState(false);
  const [resetId, setResetId] = useState<string | null>(null);
  // Shown once, right after provisioning — it is the only time the password
  // exists in readable form anywhere.
  const [issued, setIssued] = useState<ParentLoginCreated | null>(null);
  // Create on a child whose guardian's e-mail already has a login links the
  // child to that account and leaves its password alone. Reset answers
  // existed too, but it does set the password it returns - so this is only
  // ever set by Create.
  const [linkedOnly, setLinkedOnly] = useState(false);

  // Loaded up front, not after the first search: the Class filter is what you
  // search BY, so gating it on having searched left it permanently empty.
  const classesQ = useQuery({ queryKey: ["classes"], queryFn: () => api.classes() });
  const classes = useMemo(
    () => [...(classesQ.data?.items ?? [])].sort(compareClasses),
    [classesQ.data],
  );

  const listQ = useQuery({
    queryKey: ["parent-logins", searchBy, klass, phone],
    queryFn: () => api.parentLogins(searchBy === "Class Filter" ? { class_id: klass } : { phone }),
    enabled: submitted,
  });
  const allRows = listQ.data ?? [];
  const counts: Record<ParentLoginShow, number> = {
    all: allRows.length,
    without: allRows.filter((r) => !r.has_login).length,
    active: allRows.filter((r) => r.has_login && r.is_active).length,
    disabled: allRows.filter((r) => r.has_login && !r.is_active).length,
  };
  const rows = allRows.filter((r) =>
    show === "all" ? true
      : show === "without" ? !r.has_login
      : show === "active" ? r.has_login && r.is_active
      : r.has_login && !r.is_active);
  const invalidate = () => qc.invalidateQueries({ queryKey: ["parent-logins"] });

  const create = useMutation({
    mutationFn: (studentId: string) => api.createParentLogin({ student_id: studentId }),
    onSuccess: (r) => { setIssued(r); setLinkedOnly(r.existed); invalidate(); },
  });
  const setState = useMutation({
    mutationFn: ({ id, active }: { id: string; active: boolean }) => api.setParentLoginState(id, active),
    onSuccess: invalidate,
  });
  const reset = useMutation({
    mutationFn: (id: string) => api.resetParentPassword(id),
    onSuccess: (r) => { setIssued(r); setLinkedOnly(false); },
  });

  async function doCreate(studentId: string, name: string) {
    try {
      const r = await create.mutateAsync(studentId);
      notify(r.existed
        ? `Linked ${name} to the existing parent login ${r.username}`
        : `Parent login created for ${name} — ${r.username}`);
    } catch (e) {
      // The duplicate refusal is the useful message here, so show it verbatim.
      notify(e instanceof Error ? e.message : "Couldn't create the parent login");
    }
  }
  async function doToggle(guardianId: string, active: boolean, name: string) {
    try {
      await setState.mutateAsync({ id: guardianId, active });
      notify(active ? `Login enabled for ${name} ✓` : `Login disabled for ${name} ✓`);
    } catch (e) {
      notify(e instanceof Error ? e.message : "Couldn't change the login");
    }
  }

  return (
    <div className="w-full space-y-6">
      <PageTitle>{heading}</PageTitle>

      {/* Search */}
      <section className="rounded-2xl border border-slate-100 bg-white p-5 shadow-sm sm:p-6">
        <h2 className="mb-4 border-b border-slate-100 pb-3 text-base font-bold text-ink-900">Search Student Parent Login</h2>

        <p className="mb-2 text-sm font-semibold text-slate-700">Search By</p>
        <div className="mb-5 flex flex-wrap items-center gap-6">
          {SEARCH_BY.map((o) => (
            <Radio key={o} label={o} checked={searchBy === o} onChange={() => { setSearchBy(o); setSubmitted(false); }} />
          ))}
        </div>

        {searchBy === "Student Phone" ? (
          <div>
            <label className="mb-1.5 block text-sm font-semibold text-slate-700">Registration Phone</label>
            <input value={phone} onChange={(e) => setPhone(e.target.value)} onKeyDown={(e) => e.key === "Enter" && setSubmitted(true)} placeholder="Enter Registered Phone" className={inp} />
          </div>
        ) : (
          <div className="max-w-md">
            <label className="mb-1.5 block text-sm font-semibold text-slate-700">Class</label>
            <div className="relative">
              <select value={klass} onChange={(e) => setKlass(e.target.value)} className={`${inp} appearance-none pr-9 ${klass ? "" : "text-slate-400"}`}>
                <option value="">Select…</option>
                {classes.map((c) => <option key={c.id} value={c.id} className="text-ink-800">{c.name}</option>)}
              </select>
              <ChevronDown className="pointer-events-none absolute right-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
            </div>
          </div>
        )}

        <div className="mt-5 flex justify-end">
          <button onClick={() => { setSubmitted(true); void listQ.refetch(); }} className="inline-flex h-11 items-center gap-2 rounded-xl bg-emerald-600 px-6 text-sm font-semibold text-white transition hover:bg-emerald-700"><SearchIcon className="h-4 w-4" /> Search</button>
        </div>
      </section>

      {issued && linkedOnly ? (
        // The password generated for the request was never set, so showing it
        // would hand the school one that does not work.
        <section className="rounded-2xl border border-emerald-200 bg-emerald-50 p-5 shadow-sm" data-testid="issued-credentials">
          <h2 className="text-base font-bold text-emerald-900">Linked to an existing parent login</h2>
          <p className="mt-1 text-sm text-emerald-800">
            {issued.username} already signs in to the parent portal, so this child was added to that account.
            The password is unchanged: the parent keeps using the one they have. If they have lost it, use Reset on their row here.
          </p>
          <dl className="mt-3 grid gap-2 text-sm sm:grid-cols-2">
            <div><dt className="font-semibold text-emerald-900">Username</dt><dd className="font-mono text-emerald-800">{issued.username}</dd></div>
            <div><dt className="font-semibold text-emerald-900">Password</dt><dd className="text-emerald-800">Unchanged</dd></div>
          </dl>
          <button onClick={() => setIssued(null)} className="mt-4 inline-flex h-9 items-center rounded-lg border border-emerald-300 bg-white px-4 text-xs font-semibold text-emerald-800 hover:bg-emerald-100">Done</button>
        </section>
      ) : issued && (
        <section className="rounded-2xl border border-emerald-200 bg-emerald-50 p-5 shadow-sm" data-testid="issued-credentials">
          <h2 className="text-base font-bold text-emerald-900">Credentials for {issued.guardian_name}</h2>
          <p className="mt-1 text-sm text-emerald-800">
            Give these to the parent — the password is shown once and is not stored in readable form.
          </p>
          <dl className="mt-3 grid gap-2 text-sm sm:grid-cols-2">
            <div><dt className="font-semibold text-emerald-900">Username</dt><dd className="font-mono text-emerald-800">{issued.username}</dd></div>
            <div><dt className="font-semibold text-emerald-900">Password</dt><dd className="font-mono text-emerald-800">{issued.password}</dd></div>
          </dl>
          <button onClick={() => setIssued(null)} className="mt-4 inline-flex h-9 items-center rounded-lg border border-emerald-300 bg-white px-4 text-xs font-semibold text-emerald-800 hover:bg-emerald-100">Done</button>
        </section>
      )}

      {/* Results */}
      {submitted && (
        <section className="rounded-2xl border border-slate-100 bg-white p-5 shadow-sm sm:p-6">
          <div className="mb-4 flex flex-wrap items-center justify-between gap-3 border-b border-slate-100 pb-3">
            <h2 className="text-base font-bold text-ink-900">Parent Logins</h2>
            <div className="flex flex-wrap items-center gap-2" role="group" aria-label="Show">
              {SHOW.map((o) => (
                <button
                  key={o.id}
                  type="button"
                  onClick={() => setShow(o.id)}
                  aria-pressed={show === o.id}
                  className={`inline-flex h-8 items-center gap-1.5 rounded-full border px-3 text-xs font-semibold transition ${
                    show === o.id ? "border-brand-500 bg-brand-50 text-brand-700" : "border-slate-200 text-slate-600 hover:bg-slate-50"
                  }`}
                >
                  {o.label}
                  {!listQ.isLoading && <span className="text-slate-400">{counts[o.id]}</span>}
                </button>
              ))}
            </div>
          </div>
          {listQ.isLoading ? <p className="py-6 text-center text-sm text-slate-400">Searching…</p>
            : allRows.length === 0 ? <p className="py-6 text-center text-sm text-slate-400">No data available in table</p>
            : rows.length === 0 ? <p className="py-6 text-center text-sm text-slate-400">
                {show === "without" ? "Every family in this search already has a parent login." : "No students in this search match that filter."}
              </p>
            : (
              <div className="overflow-x-auto rounded-xl border border-slate-100">
                <table className="w-full min-w-[860px] text-sm">
                  <thead>
                    <tr className="border-b border-slate-100 text-left text-xs font-semibold uppercase tracking-wide text-slate-400">
                      <th className="px-4 py-3">#</th><th className="px-4 py-3">Student</th><th className="px-4 py-3">Class</th><th className="px-4 py-3">Parent</th><th className="px-4 py-3">Phone</th><th className="px-4 py-3">Username</th><th className="px-4 py-3">Status</th><th className="px-4 py-3 text-right">Action</th>
                    </tr>
                  </thead>
                  <tbody>
                    {rows.map((r, i) => (
                      <tr key={r.student_id} className="border-b border-slate-50 last:border-0 hover:bg-slate-50/60">
                        <td className="px-4 py-3 text-slate-500">{i + 1}</td>
                        <td className="px-4 py-3 font-medium text-ink-800">{r.student_name}</td>
                        <td className="px-4 py-3 text-ink-700">{r.class_name ? `${r.class_name}${r.section_name ? ` – ${r.section_name}` : ""}` : "—"}</td>
                        <td className="px-4 py-3 text-ink-700">{r.guardian_name ?? "—"}</td>
                        <td className="px-4 py-3 text-ink-700">{r.phone ?? "—"}</td>
                        <td className="px-4 py-3 font-mono text-ink-700">{r.username ?? "—"}</td>
                        <td className="px-4 py-3">
                          <span className={`inline-flex rounded-full px-2.5 py-0.5 text-xs font-semibold ${
                            !r.has_login ? "bg-slate-100 text-slate-500"
                              : r.is_active ? "bg-emerald-50 text-emerald-700" : "bg-rose-50 text-rose-600"
                          }`}>
                            {!r.has_login ? "Not Created" : r.is_active ? "Active" : "Disabled"}
                          </span>
                        </td>
                        <td className="px-4 py-3">
                          <div className="flex items-center justify-end gap-2">
                            {!r.has_login ? (
                              // A family with no login is the one Create is for. A
                              // student with no guardian on record still gets the
                              // button: the refusal says to add a guardian first.
                              <button
                                onClick={() => doCreate(r.student_id, r.student_name)}
                                disabled={create.isPending}
                                className="inline-flex h-9 items-center gap-1.5 rounded-lg bg-gradient-to-r from-accent-400 to-accent-500 px-3 text-xs font-semibold text-white transition hover:brightness-95 disabled:opacity-40"
                              >
                                <UserPlus className="h-3.5 w-3.5" /> Create Login
                              </button>
                            ) : r.guardian_id ? (
                              <>
                                <button onClick={() => setResetId(r.guardian_id)} className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-slate-200 px-3 text-xs font-semibold text-slate-700 transition hover:bg-slate-50"><KeyRound className="h-3.5 w-3.5" /> Reset</button>
                                <button
                                  onClick={() => doToggle(r.guardian_id!, !r.is_active, r.student_name)}
                                  disabled={setState.isPending}
                                  className={`inline-flex h-9 items-center gap-1.5 rounded-lg px-3 text-xs font-semibold text-white transition disabled:opacity-50 ${r.is_active ? "bg-rose-600 hover:bg-rose-700" : "bg-emerald-600 hover:bg-emerald-700"}`}
                                >
                                  <RotateCcw className="h-3.5 w-3.5" /> {r.is_active ? "Disable" : "Enable"}
                                </button>
                              </>
                            ) : (
                              <span className="text-xs text-slate-400">No login yet</span>
                            )}
                          </div>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
        </section>
      )}

      {resetId != null && (
        <ConfirmModal
          title="Reset password"
          message="Issue a new password for this parent? The current one stops working immediately."
          confirmLabel="Reset"
          onClose={() => setResetId(null)}
          onConfirm={async () => {
            const id = resetId;
            setResetId(null);
            try {
              await reset.mutateAsync(id);
              notify("New password issued ✓");
            } catch (e) {
              notify(e instanceof Error ? e.message : "Couldn't reset the password");
            }
          }}
        />
      )}
      <Toast message={toast} />
    </div>
  );
}
