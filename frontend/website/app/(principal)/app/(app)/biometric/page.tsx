"use client";

import { RecordsModule, type Field } from "@principal/components/RecordsModule";

// The kind of device and whether it is in use are chosen, not optional: a device
// saved with neither (Principal BUG-61) showed up as "—" in every list and could
// not be picked when a punch was logged.
const FIELDS: Field[] = [
  { key: "device_name", label: "Device Name", required: true, placeholder: "e.g. Main Gate Scanner" },
  { key: "location", label: "Location", placeholder: "e.g. Main gate" },
  { key: "type", label: "Device Type", type: "select", options: ["Fingerprint", "Face", "RFID / Card"], required: true },
  { key: "status", label: "Status", type: "select", options: ["Active", "Inactive"], required: true },
];

export default function Page() {
  return (
    <RecordsModule
      module="biometric"
      title="Biometric Devices"
      subtitle="The attendance devices at your gates. Biometric Logs records punches against these."
      addLabel="Add Device"
      uniqueBy="device_name"
      fields={FIELDS}
      columns={["device_name", "location", "type", "status"]}
      dateFilter={false}
    />
  );
}
