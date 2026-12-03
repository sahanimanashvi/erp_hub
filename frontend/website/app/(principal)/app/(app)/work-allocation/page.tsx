"use client";

import { useMemo } from "react";
import { useQuery } from "@tanstack/react-query";
import { api } from "@skolar/api";
import { RecordsModule, type Field } from "@principal/components/RecordsModule";

export default function Page() {
  // Staff is a picker over the real roster, so an allocation always lands
  // against an employee that exists (free text made "Ravi" and "Ravi K" two people).
  const staffQ = useQuery({ queryKey: ["staff"], queryFn: () => api.staff() });
  const staffNames = useMemo(
    () => (staffQ.data?.items ?? []).map((s) => `${s.first_name} ${s.last_name ?? ""}`.trim()).filter(Boolean).sort((a, b) => a.localeCompare(b)),
    [staffQ.data],
  );
  const FIELDS: Field[] = useMemo(() => [
    { key: "staff", label: "Staff", type: "select", options: staffNames, required: true },
    { key: "task", label: "Task / Duty", required: true, placeholder: "e.g. Morning assembly duty, Exam invigilation" },
    // A deadline is ahead, never already gone (sheet round 9, BUG-87); the API
    // holds the same rule (record_rules.check_work_allocation).
    { key: "deadline", label: "Deadline", type: "date", notPast: true },
    { key: "status", label: "Status", type: "select", options: ["Assigned", "In Progress", "Completed"] },
  ], [staffNames]);

  return (
    <RecordsModule filterKeys={["staff"]} module="work-allocation" title="Duty Allocation" addLabel="Assign Work" fields={FIELDS} columns={["staff", "task", "deadline", "status"]} />
  );
}
