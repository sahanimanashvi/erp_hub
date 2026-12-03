"use client";

import { useQuery } from "@tanstack/react-query";
import { api, ApiClientError, type CollegeGrievance } from "@skolar/api";
import { GrievanceDesk, type DeskGrievance } from "@skolar/ui";
import { Toast, useToast } from "@staff/components/actions";
import { ErrorState, PageHeader, Spinner } from "@staff/components/ui";

const asDesk = (g: CollegeGrievance) => g as DeskGrievance;
const desk = {
  loadList: async () => (await api.grievances()).map(asDesk),
  loadOne: async (id: string) => asDesk(await api.grievance(id)),
  act: async (id: string, b: Parameters<typeof api.grievanceAction>[1]) => asDesk(await api.grievanceAction(id, b)),
  reply: async (id: string, m: string) => asDesk(await api.grievanceReply(id, m)),
};

/** The grievance committee's desk, for its members in the staff portal. */
export default function CommitteeGrievancesPage() {
  const [toast, notify] = useToast();
  const settings = useQuery({ queryKey: ["college", "grievance-settings"], queryFn: api.grievanceSettings, retry: false });
  return (
    <div className="space-y-6">
      <PageHeader title="Student Grievances" subtitle="As a member of the grievance committee: acknowledge, answer and settle each grievance within the days allowed." />
      {settings.isLoading ? <Spinner /> : settings.isError ? (
        <ErrorState message={settings.error instanceof ApiClientError ? settings.error.error.message : "Grievances could not be loaded."} />
      ) : <GrievanceDesk {...desk} committee={settings.data?.committee ?? []} onChanged={notify} />}
      <Toast message={toast} />
    </div>
  );
}
