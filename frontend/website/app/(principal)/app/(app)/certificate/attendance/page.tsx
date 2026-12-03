"use client";

import { CertificateForm } from "@principal/components/CertificateForm";

export default function AttendanceCertificatePage() {
  return (
    <CertificateForm
      heading="Attendance Certificate"
      audience="student"
      certType="attendance"
      fields={[
        { key: "referenceNo", label: "Reference No", required: true },
        // For the chosen student the counts come from the attendance register
        // over this period, not typed; by hand is a separate, explicit choice
        // (Principal BUG-022).
        { key: "periodFrom", label: "Period From", type: "date", required: true, notFuture: true, register: "start" },
        { key: "periodTo", label: "Period To", type: "date", required: true, notFuture: true, notBefore: "periodFrom", register: "end" },
        { key: "totalWorkingDays", label: "Total Working Days", type: "number", count: true, required: true, register: "workingDays" },
        { key: "totalPresent", label: "Total Present", type: "number", count: true, required: true, register: "present" },
        // Worked out from the two counts, not typed (Principal BUG-129).
        { key: "attendancePercent", label: "Attendance %", computed: (v) => (Number(v.totalWorkingDays) > 0 && v.totalPresent ? (Math.round((Number(v.totalPresent) / Number(v.totalWorkingDays)) * 1000) / 10).toString() : "") },
        { key: "purpose", label: "Purpose", required: true },
      ]}
      check={(v) => {
        const total = Number(v.totalWorkingDays || 0), present = Number(v.totalPresent || 0);
        return v.totalPresent && v.totalWorkingDays && present > total ? `Total Present (${present}) cannot be more than Total Working Days (${total}).` : "";
      }}
    />
  );
}
