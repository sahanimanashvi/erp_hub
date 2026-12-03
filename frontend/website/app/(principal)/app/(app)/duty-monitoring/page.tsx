"use client";

import { useMemo } from "react";
import { useQuery } from "@tanstack/react-query";
import { api } from "@skolar/api";
import { RecordsModule, type Field } from "@principal/components/RecordsModule";

export default function Page() {
  // Staff is picked from the roster, as on Work Allocation: a typed name could
  // match nobody, or be two spellings of one person (sheet round 9, BUG-88).
  const staffQ = useQuery({ queryKey: ["staff"], queryFn: () => api.staff() });
  const staffNames = useMemo(
    () => Array.from(new Set((staffQ.data?.items ?? [])
      .filter((s) => s.status !== "inactive")
      .map((s) => `${s.first_name} ${s.last_name ?? ""}`.trim())
      .filter(Boolean)))
      .sort((a, b) => a.localeCompare(b)),
    [staffQ.data],
  );
  const FIELDS: Field[] = useMemo(() => [
    { key: "staff", label: "Staff", type: "select", options: staffNames, required: true },
    { key: "duty", label: "Duty", required: true },
    { key: "date", label: "Date", type: "date" },
    { key: "status", label: "Status", type: "select", options: ["Scheduled", "Present", "Absent", "Swapped"] },
  ], [staffNames]);

  return (
    <RecordsModule filterKeys={["staff", "duty"]} module="duty-monitoring" title="Duty Monitoring" addLabel="Add Duty" fields={FIELDS} columns={["staff", "duty", "date", "status"]} />
  );
}
