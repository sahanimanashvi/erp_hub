"use client";

import { useQuery } from "@tanstack/react-query";
import { api } from "@skolar/api";
import { RecordsModule, type Field } from "@principal/components/RecordsModule";

/**
 * Device Logs. A punch is logged against one of the school's registered
 * Biometric Devices, picked from the list: Device used to be free text, so a
 * log saved without choosing a device (or with a misspelt one) belonged to no
 * device at all (Principal BUG-61).
 */
export default function Page() {
  const devicesQ = useQuery({ queryKey: ["records", "biometric"], queryFn: () => api.moduleRecords("biometric") });
  const devices = (devicesQ.data ?? [])
    .map((r) => String((r.data as Record<string, unknown>).device_name ?? "").trim())
    .filter(Boolean);
  const FIELDS: Field[] = [
    { key: "device", label: "Device", type: "select", options: [...new Set(devices)], required: true },
    { key: "person", label: "Person", required: true, placeholder: "Name or ID" },
    { key: "timestamp", label: "Date", type: "date", required: true },
    { key: "time", label: "Time", type: "time", required: true },
    { key: "direction", label: "Direction", type: "select", options: ["In", "Out"], required: true },
    { key: "result", label: "Result", type: "select", options: ["Success", "Failed", "Unknown"] },
  ];
  return (
    <RecordsModule
      module="attendance-device-logs"
      title="Biometric Logs"
      subtitle={devicesQ.isSuccess && devices.length === 0 ? "No devices yet: register one under Biometric Devices to log its punches." : undefined}
      addLabel="Add Log"
      fields={FIELDS}
      columns={["device", "person", "timestamp", "time", "direction", "result"]}
    />
  );
}
