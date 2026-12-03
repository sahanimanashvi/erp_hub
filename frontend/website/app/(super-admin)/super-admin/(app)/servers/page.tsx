"use client";

import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { cp, type CpDeployment, type CpDeploymentCreated, type CpDeploymentProbe } from "@skolar/api";
import { CheckCircle2, Copy, KeyRound, Loader2, Pencil, Plus, RefreshCw, Server, Wifi, XCircle } from "lucide-react";
import { Card, EmptyState, ErrorState, PageHeader, Spinner } from "@super-admin/components/ui";
import { ConfirmModal, ModalShell, Toast, useToast } from "@super-admin/components/actions";
import { Field, btnGhost, btnPrimary, btnSmall, errorText, fmtWhen, inp } from "@super-admin/components/cp-kit";

const STATUS_TONE: Record<string, string> = {
  active: "bg-emerald-50 text-emerald-700",
  draining: "bg-amber-50 text-amber-700",
  disabled: "bg-slate-100 text-slate-600",
};

type Probe = CpDeploymentProbe & { url: string };

/**
 * Test a backend address before saving it. A result only counts for the exact
 * address it was run on, so editing the address after a pass asks for a new test.
 */
function useAddressTest(deploymentId?: string) {
  const [probe, setProbe] = useState<Probe | null>(null);
  const mut = useMutation({
    mutationFn: (url: string) => cp.testDeployment({ api_url: url, deployment_id: deploymentId }),
    onSuccess: (r, url) => setProbe({ ...r, url }),
    onError: (e, url) => setProbe({ ok: false, error: errorText(e), url }),
  });
  return {
    run: (url: string) => mut.mutate(url.trim()),
    pending: mut.isPending,
    reset: () => setProbe(null),
    resultFor: (url: string) => (probe && probe.url === url.trim() ? probe : null),
    passed: (url: string) => !!probe && probe.ok && probe.url === url.trim(),
  };
}

function AddressField({
  value, onChange, test, disabled, hint,
}: {
  value: string;
  onChange: (v: string) => void;
  test: ReturnType<typeof useAddressTest>;
  disabled?: boolean;
  hint: string;
}) {
  const result = test.resultFor(value);
  return (
    <div className="sm:col-span-2">
      <Field label="Backend address" hint={hint}>
        <div className="flex gap-2">
          <input value={value} onChange={(e) => onChange(e.target.value)} disabled={disabled} className={inp} placeholder="http://10.0.0.12:8000" />
          {!disabled && (
            <button type="button" onClick={() => test.run(value)} disabled={test.pending || value.trim().length < 8} className={`${btnGhost} shrink-0`}>
              {test.pending ? <Loader2 className="h-4 w-4 animate-spin" /> : <Wifi className="h-4 w-4" />} Test
            </button>
          )}
        </div>
      </Field>
      {!disabled && result && (
        <p className={`mt-2 flex items-start gap-2 rounded-lg px-3 py-2 text-xs ${result.ok ? "bg-emerald-50 text-emerald-700" : "bg-rose-50 text-rose-700"}`}>
          {result.ok ? <CheckCircle2 className="mt-px h-4 w-4 shrink-0" /> : <XCircle className="mt-px h-4 w-4 shrink-0" />}
          <span>
            {!result.ok
              ? result.error
              : result.key === "ok"
                ? `The server answered with its key${result.schools != null ? ` and holds ${result.schools} schools` : ""}.`
                : result.key === "missing"
                  ? "A Skolar ERP backend answered, but it has no key set yet. Put the key in its .env and restart it."
                  : "A Skolar ERP backend answered. Its key is issued when you add it."}
          </span>
        </p>
      )}
    </div>
  );
}

const EMPTY_FORM = { code: "", name: "", kind: "shared", region: "", api_url: "", portal_domain: "" };

/**
 * Servers — where schools run.
 *
 * Each school lives on one server: a shared one holding several schools, or a
 * dedicated one holding one. This central server is always the first, "primary".
 * Adding a server issues its key; the server is configured with it and the
 * control plane can then list, provision, suspend and set plans for its
 * schools, and its AI calls come through this server's gateway.
 */
export default function ServersPage() {
  const qc = useQueryClient();
  const [toast, notify] = useToast();
  const listQ = useQuery({ queryKey: ["cp-deployments"], queryFn: cp.deployments });
  const refresh = () => {
    qc.invalidateQueries({ queryKey: ["cp-deployments"] });
    qc.invalidateQueries({ queryKey: ["cp-schools"] });
  };

  const [adding, setAdding] = useState(false);
  const [form, setForm] = useState(EMPTY_FORM);
  const [issued, setIssued] = useState<CpDeploymentCreated | null>(null);
  const addTest = useAddressTest();

  const addMut = useMutation({
    mutationFn: () => cp.addDeployment({
      code: form.code.trim(), name: form.name.trim(), kind: form.kind, region: form.region.trim() || null,
      api_url: form.api_url.trim(), portal_domain: form.portal_domain.trim() || null,
    }),
    onSuccess: (r) => { setAdding(false); setForm(EMPTY_FORM); addTest.reset(); setIssued(r); refresh(); },
    onError: (e) => notify(errorText(e)),
  });
  const checkMut = useMutation({
    mutationFn: (d: CpDeployment) => cp.checkDeployment(d.id),
    onSuccess: (h) => { refresh(); notify(h.ok ? "The server answered." : `No answer: ${h.error}`); },
    onError: (e) => notify(errorText(e)),
  });
  const syncMut = useMutation({
    mutationFn: (d: CpDeployment) => cp.syncDeployment(d.id),
    onSuccess: (r) => { refresh(); notify(`${r.schools} schools · ${r.added} new · ${r.pushed} policies sent`); },
    onError: (e) => notify(errorText(e)),
  });
  const statusMut = useMutation({
    mutationFn: ({ d, status }: { d: CpDeployment; status: CpDeployment["status"] }) => cp.updateDeployment(d.id, { status }),
    onSuccess: () => { setDisabling(null); refresh(); notify("Saved."); },
    onError: (e) => { setDisabling(null); notify(errorText(e)); },
  });
  // Disabling cuts sign-in and AI for every school on the server, so it is confirmed first.
  const [disabling, setDisabling] = useState<CpDeployment | null>(null);
  function setStatus(d: CpDeployment, status: CpDeployment["status"]) {
    if (status === "disabled") setDisabling(d);
    else statusMut.mutate({ d, status });
  }

  const [editing, setEditing] = useState<CpDeployment | null>(null);
  const [edit, setEdit] = useState({ name: "", kind: "shared", region: "", api_url: "", portal_domain: "" });
  const editTest = useAddressTest(editing?.id);
  function startEdit(d: CpDeployment) {
    setEdit({ name: d.name, kind: d.kind, region: d.region ?? "", api_url: d.api_url, portal_domain: d.portal_domain ?? "" });
    editTest.reset();
    setEditing(d);
  }
  const addressChanged = !!editing && edit.api_url.trim().replace(/\/+$/, "") !== editing.api_url;
  const editMut = useMutation({
    mutationFn: (d: CpDeployment) => cp.updateDeployment(d.id, {
      name: edit.name.trim(), kind: edit.kind as CpDeployment["kind"], region: edit.region.trim() || null,
      portal_domain: edit.portal_domain.trim() || null,
      // The primary's address comes from its own environment, not from here.
      ...(d.is_primary ? {} : { api_url: edit.api_url.trim() }),
    }),
    onSuccess: () => { setEditing(null); refresh(); notify("Saved."); },
    onError: (e) => notify(errorText(e)),
  });
  const [rotating, setRotating] = useState<CpDeployment | null>(null);
  const rotateMut = useMutation({
    mutationFn: (d: CpDeployment) => cp.rotateDeploymentKey(d.id),
    onSuccess: (r) => { setRotating(null); setIssued(r); refresh(); },
    onError: (e) => notify(errorText(e)),
  });

  function copy(text: string) {
    void navigator.clipboard?.writeText(text).then(() => notify("Copied."), () => notify("Copy failed — select and copy it."));
  }

  const rows = listQ.data ?? [];
  return (
    <>
      <PageHeader
        title="Servers"
        subtitle="Where each school runs. Schools share a server or have one of their own; this console manages all of them."
        action={<button onClick={() => setAdding(true)} className={btnPrimary}><Plus className="h-4 w-4" /> Add server</button>}
      />

      {listQ.isLoading ? (
        <Spinner />
      ) : listQ.isError ? (
        <ErrorState message={errorText(listQ.error, "Couldn't load servers.")} />
      ) : !rows.length ? (
        <EmptyState
          title="No servers registered"
          hint="Set CELL_SECRET on this server and it registers itself as the primary server on the next visit."
        />
      ) : (
        <div className="grid gap-4 lg:grid-cols-2">
          {rows.map((d) => (
            <Card key={d.id} className="flex flex-col">
              <div className="flex items-start gap-3">
                <span className="grid h-11 w-11 shrink-0 place-items-center rounded-2xl bg-brand-50 text-brand-600"><Server className="h-5 w-5" /></span>
                <div className="min-w-0 flex-1">
                  <p className="font-bold text-ink-900">{d.name} {d.is_primary && <span className="ml-1 rounded-full bg-brand-50 px-2 py-0.5 text-xs font-semibold text-brand-700">primary</span>}</p>
                  <p className="truncate text-xs text-slate-500">{d.code} · {d.kind === "dedicated" ? "dedicated" : "shared"}{d.region ? ` · ${d.region}` : ""}</p>
                </div>
                <span className={`rounded-full px-2 py-0.5 text-xs font-semibold capitalize ${STATUS_TONE[d.status]}`}>{d.status}</span>
              </div>
              <dl className="mt-4 grid grid-cols-2 gap-x-4 gap-y-2 text-sm">
                <dt className="text-slate-500">Schools</dt><dd className="font-semibold text-ink-800">{d.schools}</dd>
                <dt className="text-slate-500">API</dt><dd className="truncate text-ink-700" title={d.api_url}>{d.api_url}</dd>
                <dt className="text-slate-500">Portals</dt><dd className="truncate text-ink-700" title={d.portal_urls.principal}>{d.portal_urls.principal?.replace(/^https?:\/\//, "")}</dd>
                <dt className="text-slate-500">Key</dt><dd className="text-ink-700">{d.secret_last4 ? `…${d.secret_last4}` : "unreadable — rotate it"}</dd>
                <dt className="text-slate-500">Last answered</dt>
                <dd className="flex items-center gap-1.5 text-ink-700">
                  {d.health ? (d.health.ok ? <CheckCircle2 className="h-4 w-4 text-emerald-500" /> : <XCircle className="h-4 w-4 text-rose-500" />) : null}
                  {fmtWhen(d.last_seen_at)}
                </dd>
              </dl>
              {d.health && !d.health.ok && <p className="mt-2 rounded-lg bg-rose-50 px-3 py-2 text-xs text-rose-700">{d.health.error}</p>}
              <div className="mt-auto flex flex-wrap gap-2 pt-4">
                <button onClick={() => checkMut.mutate(d)} disabled={checkMut.isPending} className={btnSmall}>
                  {checkMut.isPending && checkMut.variables?.id === d.id ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Wifi className="h-3.5 w-3.5" />} Check
                </button>
                <button onClick={() => syncMut.mutate(d)} disabled={syncMut.isPending} className={btnSmall}>
                  {syncMut.isPending && syncMut.variables?.id === d.id ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <RefreshCw className="h-3.5 w-3.5" />} Sync schools
                </button>
                <button onClick={() => startEdit(d)} className={btnSmall}><Pencil className="h-3.5 w-3.5" /> Edit</button>
                {!d.is_primary && (
                  <button onClick={() => setRotating(d)} className={btnSmall}><KeyRound className="h-3.5 w-3.5" /> New key</button>
                )}
                <select
                  value={d.status}
                  onChange={(e) => setStatus(d, e.target.value as CpDeployment["status"])}
                  disabled={statusMut.isPending}
                  className="h-8 rounded-lg border border-slate-200 bg-white px-2 text-xs font-semibold text-ink-700"
                  aria-label="Server status"
                >
                  <option value="active">Active</option>
                  <option value="draining">Draining (no new schools)</option>
                  {/* Disabling the primary would lock everyone on it out, super admins included. */}
                  {(!d.is_primary || d.status === "disabled") && <option value="disabled">Disabled</option>}
                </select>
              </div>
            </Card>
          ))}
        </div>
      )}

      {adding && (
        <ModalShell title="Add a server" subtitle="A school server running the ERP, reachable from this one." onClose={() => setAdding(false)}>
          <div className="grid gap-4 px-6 py-5 sm:grid-cols-2">
            <Field label="Code" hint="Short and permanent, e.g. mumbai-2">
              <input value={form.code} onChange={(e) => setForm({ ...form, code: e.target.value.toLowerCase() })} className={inp} />
            </Field>
            <Field label="Name"><input value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} className={inp} placeholder="Mumbai shared 2" /></Field>
            <Field label="Kind">
              <select value={form.kind} onChange={(e) => setForm({ ...form, kind: e.target.value })} className={inp}>
                <option value="shared">Shared — several schools</option>
                <option value="dedicated">Dedicated — one school</option>
              </select>
            </Field>
            <Field label="Region (optional)"><input value={form.region} onChange={(e) => setForm({ ...form, region: e.target.value })} className={inp} /></Field>
            <AddressField
              value={form.api_url}
              onChange={(v) => setForm({ ...form, api_url: v })}
              test={addTest}
              hint="How this server reaches it. Test it before adding: the ERP must already be installed and running there."
            />
            <Field label="Portal domain" hint="Its portals are student., staff., parent. and app. under this">
              <input value={form.portal_domain} onChange={(e) => setForm({ ...form, portal_domain: e.target.value })} className={inp} placeholder="s2.skolarbot.com" />
            </Field>
          </div>
          <div className="flex justify-end gap-2 border-t border-slate-100 px-6 py-4">
            <button onClick={() => setAdding(false)} className={btnGhost}>Cancel</button>
            <button
              onClick={() => addMut.mutate()}
              disabled={addMut.isPending || !form.code || !form.name || !addTest.passed(form.api_url)}
              title={addTest.passed(form.api_url) ? undefined : "Test the backend address first"}
              className={btnPrimary}
            >
              {addMut.isPending ? <Loader2 className="h-4 w-4 animate-spin" /> : <Plus className="h-4 w-4" />} Add server
            </button>
          </div>
        </ModalShell>
      )}

      {editing && (
        <ModalShell title={`Edit ${editing.name}`} subtitle={`Code ${editing.code} stays as it is.`} onClose={() => setEditing(null)}>
          <div className="grid gap-4 px-6 py-5 sm:grid-cols-2">
            <Field label="Name"><input value={edit.name} onChange={(e) => setEdit({ ...edit, name: e.target.value })} className={inp} /></Field>
            <Field label="Kind">
              <select value={edit.kind} onChange={(e) => setEdit({ ...edit, kind: e.target.value })} className={inp}>
                <option value="shared">Shared — several schools</option>
                <option value="dedicated">Dedicated — one school</option>
              </select>
            </Field>
            <Field label="Region (optional)"><input value={edit.region} onChange={(e) => setEdit({ ...edit, region: e.target.value })} className={inp} /></Field>
            <Field label="Portal domain" hint="Its portals are student., staff., parent. and app. under this">
              <input value={edit.portal_domain} onChange={(e) => setEdit({ ...edit, portal_domain: e.target.value })} className={inp} />
            </Field>
            <AddressField
              value={edit.api_url}
              onChange={(v) => setEdit({ ...edit, api_url: v })}
              test={editTest}
              disabled={editing.is_primary}
              hint={editing.is_primary
                ? "Set by SELF_API_URL in this server's own .env; change it there and restart."
                : "A changed address must pass the test before saving, so the server isn't cut off."}
            />
          </div>
          <div className="flex justify-end gap-2 border-t border-slate-100 px-6 py-4">
            <button onClick={() => setEditing(null)} className={btnGhost}>Cancel</button>
            <button
              onClick={() => editMut.mutate(editing)}
              disabled={editMut.isPending || edit.name.trim().length < 2 || (addressChanged && !editTest.passed(edit.api_url))}
              title={addressChanged && !editTest.passed(edit.api_url) ? "Test the new address first" : undefined}
              className={btnPrimary}
            >
              {editMut.isPending ? <Loader2 className="h-4 w-4 animate-spin" /> : <CheckCircle2 className="h-4 w-4" />} Save
            </button>
          </div>
        </ModalShell>
      )}

      {disabling && (
        <ConfirmModal
          title={`Disable ${disabling.name}?`}
          message={
            <div className="space-y-2">
              <p>
                {disabling.schools
                  ? <>Its <strong>{disabling.schools} {disabling.schools === 1 ? "school" : "schools"}</strong> ({disabling.students} students, {disabling.staff} staff at the last sync) can no longer sign in from the central login page, and their AI stops.</>
                  : "It holds no schools now, but it stops being offered at sign-in and its AI stops."}
              </p>
              <p className="text-slate-500">Set it back to Active to undo this.</p>
            </div>
          }
          confirmLabel="Disable server"
          tone="danger"
          onClose={() => setDisabling(null)}
          onConfirm={() => statusMut.mutate({ d: disabling, status: "disabled" })}
        />
      )}

      {issued && (
        <ModalShell compact title={`Key for ${issued.deployment.name}`} subtitle="Shown once. Put it on that server, then restart its backend." onClose={() => setIssued(null)}>
          <div className="space-y-4 px-6 py-5">
            <pre className="overflow-x-auto rounded-xl bg-slate-900 p-4 text-xs leading-relaxed text-slate-100">{issued.env}</pre>
            <p className="text-sm text-slate-600">
              Once it restarts, press <strong>Check</strong>, then <strong>Sync schools</strong>. Its AI then runs through this server, with no provider key of its own.
            </p>
          </div>
          <div className="flex justify-end gap-2 border-t border-slate-100 px-6 py-4">
            <button onClick={() => copy(issued.env)} className={btnGhost}><Copy className="h-4 w-4" /> Copy</button>
            <button onClick={() => setIssued(null)} className={btnPrimary}>Done</button>
          </div>
        </ModalShell>
      )}

      {rotating && (
        <ConfirmModal
          title="Issue a new key?"
          message={`${rotating.name} stops working until its .env carries the new key and it restarts.`}
          confirmLabel="Issue new key"
          tone="danger"
          onClose={() => setRotating(null)}
          onConfirm={() => rotateMut.mutate(rotating)}
        />
      )}
      <Toast message={toast} />
    </>
  );
}
