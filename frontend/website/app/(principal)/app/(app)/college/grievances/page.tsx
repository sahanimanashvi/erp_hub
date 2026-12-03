"use client";

import { useEffect, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api, type CollegeGrievance } from "@skolar/api";
import { GrievanceDesk, type DeskGrievance } from "@skolar/ui";
import { Save } from "lucide-react";
import { Toast, useToast } from "@principal/components/actions";
import { btnGhost, errText, Field, Heading, inp, Loading, Panel } from "@principal/lib/ledger-ui";

const asDesk = (g: CollegeGrievance) => g as DeskGrievance;
// Module-level, so the desk's loaders keep one identity across renders and do not refetch on every keystroke.
const desk = {
  loadList: async () => (await api.grievances()).map(asDesk),
  loadOne: async (id: string) => asDesk(await api.grievance(id)),
  act: async (id: string, b: Parameters<typeof api.grievanceAction>[1]) => asDesk(await api.grievanceAction(id, b)),
  reply: async (id: string, m: string) => asDesk(await api.grievanceReply(id, m)),
};

/**
 * Student grievances (UGC Redress of Grievances of Students Regulations, 2023): the committee that handles them, the
 * days allowed to respond, and the desk where each one is acknowledged, assigned, answered and settled.
 */
export default function GrievancesPage() {
  const qc = useQueryClient();
  const [toast, notify] = useToast();
  const settings = useQuery({ queryKey: ["college", "grievance-settings"], queryFn: api.grievanceSettings });
  const staff = useQuery({ queryKey: ["staff"], queryFn: api.staff });
  const report = useQuery({ queryKey: ["college", "grievance-report"], queryFn: api.grievanceReport });
  const [members, setMembers] = useState<string[]>([]);
  const [days, setDays] = useState(15);
  useEffect(() => { if (settings.data) { setMembers(settings.data.committee_staff_ids); setDays(settings.data.response_days); } }, [settings.data]);
  const save = useMutation({ mutationFn: () => api.saveGrievanceSettings({ committee_staff_ids: members, response_days: days }),
    onSuccess: () => { qc.invalidateQueries({ queryKey: ["college", "grievance-settings"] }); notify("Committee saved"); }, onError: (e) => notify(errText(e, "Could not save")) });
  const changed = !!settings.data && (days !== settings.data.response_days || [...members].sort().join() !== [...settings.data.committee_staff_ids].sort().join());
  const r = report.data;
  const active = (staff.data?.items ?? []).filter((s) => s.status === "active");

  return (
    <div className="w-full space-y-5">
      <Heading title="Student Grievances" />
      {r && (
        <div className="grid gap-3 sm:grid-cols-3 xl:grid-cols-6">
          {[["Received", r.received], ["Open", r.open], ["Overdue", r.overdue], ["Resolved", r.resolved], ["Closed", r.closed], ["Average days", r.average_days ?? "—"]].map(([k, v]) => (
            <div key={k as string} className="rounded-2xl border border-slate-100 bg-white p-4 shadow-sm"><p className="text-xs font-medium text-slate-500">{k}</p><p className={`mt-1 text-xl font-bold ${k === "Overdue" && Number(v) > 0 ? "text-rose-600" : "text-ink-900"}`}>{v}</p></div>
          ))}
        </div>
      )}
      <Panel title="The committee" action={<button type="button" disabled={!changed || save.isPending} onClick={() => save.mutate()} className={btnGhost}><Save className="h-4 w-4" /> Save</button>}>
        {settings.isLoading || staff.isLoading ? <Loading /> : (
          <div className="space-y-3">
            <div role="group" aria-labelledby="committee-label">
              <p id="committee-label" className="mb-1.5 text-sm font-semibold text-slate-700">Members <span className="font-normal text-slate-400">· told of every grievance; handle them in the staff portal</span></p>
              <div className="flex flex-wrap gap-2">
                {active.map((s) => {
                  const on = members.includes(s.id);
                  return <button key={s.id} type="button" aria-pressed={on} onClick={() => setMembers(on ? members.filter((x) => x !== s.id) : [...members, s.id])}
                    className={`rounded-full border px-3 py-1 text-xs font-medium ${on ? "border-brand-500 bg-brand-50 text-brand-700" : "border-slate-200 text-slate-600 hover:border-brand-300"}`}>{s.first_name} {s.last_name ?? ""}</button>;
                })}
                {active.length === 0 && <p className="text-xs text-slate-500">No active staff yet.</p>}
              </div>
            </div>
            <div className="max-w-xs"><Field label="Days to respond" hint="UGC: 15 days"><input type="number" min={1} max={90} value={days} onChange={(e) => setDays(Number(e.target.value))} className={inp} /></Field></div>
          </div>
        )}
      </Panel>
      <GrievanceDesk {...desk} committee={settings.data?.committee ?? []}
        onChanged={(m) => { notify(m); qc.invalidateQueries({ queryKey: ["college", "grievance-report"] }); }} />
      <Toast message={toast} />
    </div>
  );
}
