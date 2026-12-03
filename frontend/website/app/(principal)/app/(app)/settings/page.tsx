"use client";

import { useEffect, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { CheckCircle2, Loader2 } from "lucide-react";
import { api } from "@skolar/api";
import { useAuth } from "@principal/lib/auth";
import { Button, Card, PageHeader, Spinner } from "@principal/components/ui";

const inp = "w-full rounded-xl border border-slate-200 px-4 py-2.5 text-sm outline-none focus:border-brand-500 focus:ring-2 focus:ring-brand-100";

export default function SettingsPage() {
  const { activeSchool } = useAuth();
  const schoolId = activeSchool?.school_id ?? "";
  const qc = useQueryClient();
  const school = useQuery({ queryKey: ["school", schoolId], queryFn: () => api.school(schoolId), enabled: !!schoolId });

  const [copied, setCopied] = useState(false);
  const [name, setName] = useState("");
  useEffect(() => {
    if (school.data) setName(school.data.name);
  }, [school.data]);

  // Plan and status are the platform's to change (super admin), so only the name is sent.
  const save = useMutation({
    mutationFn: () => api.updateSchool(schoolId, { name }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ["school", schoolId] }),
  });

  // Change password (e.g. after signing in with the emailed temporary password).
  const [curPw, setCurPw] = useState("");
  const [newPw, setNewPw] = useState("");
  const [confirmPw, setConfirmPw] = useState("");
  const [pwErr, setPwErr] = useState("");
  const changePw = useMutation({
    mutationFn: () => api.changePassword({ current_password: curPw, new_password: newPw }),
    onSuccess: () => { setCurPw(""); setNewPw(""); setConfirmPw(""); setPwErr(""); },
    onError: (e) => setPwErr((e as { error?: { message?: string } })?.error?.message ?? (e as Error).message ?? "Could not change password"),
  });
  const submitPw = () => {
    setPwErr("");
    if (curPw.length < 1) return setPwErr("Enter your current password.");
    if (newPw.length < 8) return setPwErr("New password must be at least 8 characters.");
    if (newPw !== confirmPw) return setPwErr("New passwords don't match.");
    changePw.mutate();
  };

  return (
    <>
      <PageHeader title="Settings" />
      {school.isLoading ? (
        <Spinner />
      ) : (
        <Card className="max-w-xl">
          <div className="space-y-5">
            <div>
              <label className="mb-1.5 block text-sm font-medium text-slate-700">School name</label>
              <input value={name} onChange={(e) => setName(e.target.value)} className={inp} />
            </div>
            <div>
              <label className="mb-1.5 block text-sm font-medium text-slate-700">Slug</label>
              <input value={school.data?.slug ?? ""} disabled className={`${inp} bg-slate-50 text-slate-400`} />
            </div>
            <div className="grid gap-4 sm:grid-cols-2">
              <div>
                <span className="mb-1.5 block text-sm font-medium text-slate-700">Plan</span>
                <p className={`${inp} bg-slate-50 capitalize text-slate-600`}>{school.data?.plan ?? "—"}</p>
              </div>
              <div>
                <span className="mb-1.5 block text-sm font-medium text-slate-700">Status</span>
                <p className={`${inp} bg-slate-50 capitalize text-slate-600`}>{school.data?.status ?? "—"}</p>
              </div>
            </div>
            <p className="text-xs text-slate-500">Plan and status are managed by Skolar. Contact support to change them.</p>
            <div className="flex items-center gap-3">
              <Button onClick={() => save.mutate()} disabled={save.isPending || !name.trim()}>
                {save.isPending ? <Loader2 className="h-4 w-4 animate-spin" /> : null} Save changes
              </Button>
              {save.isSuccess && (
                <span className="inline-flex items-center gap-1.5 text-sm font-medium text-emerald-600">
                  <CheckCircle2 className="h-4 w-4" /> Saved
                </span>
              )}
              {save.isError && (
                <span className="text-sm text-red-600">
                  {(save.error as { error?: { message?: string } })?.error?.message ?? "Could not save"}
                </span>
              )}
            </div>
          </div>
        </Card>
      )}

      {schoolId && (
        <Card className="mt-6 max-w-xl">
          <h2 className="text-base font-semibold text-ink-900">Skolar AI link</h2>
          <p className="mt-1 text-sm text-slate-500">
            Give this link ID and your ERP sign-in email to Skolar AI to connect your school. Staff and students then open
            Skolar AI from the ERP straight into your school.
          </p>
          <div className="mt-4 flex gap-2">
            <input value={schoolId} readOnly aria-label="Skolar AI link ID" onFocus={(e) => e.target.select()}
              className={`${inp} bg-slate-50 font-mono text-slate-600`} />
            <Button onClick={() => navigator.clipboard?.writeText(schoolId).then(() => setCopied(true)).catch(() => {})}>
              {copied ? "Copied" : "Copy"}
            </Button>
          </div>
        </Card>
      )}

      <Card className="mt-6 max-w-xl">
        <h2 className="text-base font-semibold text-ink-900">Security</h2>
        <p className="mt-1 text-sm text-slate-500">Change your password — do this after signing in with a temporary password.</p>
        <div className="mt-5 space-y-4">
          <div>
            <label className="mb-1.5 block text-sm font-medium text-slate-700">Current password</label>
            <input type="password" autoComplete="current-password" value={curPw} onChange={(e) => setCurPw(e.target.value)} className={inp} />
          </div>
          <div>
            <label className="mb-1.5 block text-sm font-medium text-slate-700">New password</label>
            <input type="password" autoComplete="new-password" value={newPw} onChange={(e) => setNewPw(e.target.value)} className={inp} placeholder="At least 8 characters" />
          </div>
          <div>
            <label className="mb-1.5 block text-sm font-medium text-slate-700">Confirm new password</label>
            <input type="password" autoComplete="new-password" value={confirmPw} onChange={(e) => setConfirmPw(e.target.value)} className={inp}
              onKeyDown={(e) => e.key === "Enter" && submitPw()} />
          </div>
          {pwErr && <p className="rounded-lg bg-red-50 px-3 py-2 text-sm text-red-600">{pwErr}</p>}
          <div className="flex items-center gap-3">
            {/* Not disabled while fields are empty: submitPw says which one is missing (AUTH-046). */}
            <Button onClick={submitPw} disabled={changePw.isPending}>
              {changePw.isPending ? <Loader2 className="h-4 w-4 animate-spin" /> : null} Change password
            </Button>
            {changePw.isSuccess && (
              <span className="inline-flex items-center gap-1.5 text-sm font-medium text-emerald-600">
                <CheckCircle2 className="h-4 w-4" /> Password changed
              </span>
            )}
          </div>
        </div>
      </Card>
    </>
  );
}
