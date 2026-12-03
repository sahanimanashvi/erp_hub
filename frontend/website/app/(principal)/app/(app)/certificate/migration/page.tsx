"use client";

import { CertificateForm } from "@principal/components/CertificateForm";

export default function MigrationCertificatePage() {
  return (
    <CertificateForm
      heading="Migration Certificate"
      audience="student"
      certType="migration"
      fields={[
        { key: "referenceNo", label: "Reference No", required: true },
        { key: "enrollmentNumber", label: "Enrollment Number", required: true, fill: "enrollment" },
        { key: "board", label: "Board / University" },
        { key: "examPassed", label: "Examination Passed" },
        { key: "passingYear", label: "Year Of Passing", type: "number", count: true },
        { key: "purpose", label: "Purpose", required: true },
      ]}
      check={(v) => {
        const y = (v.passingYear ?? "").trim();
        return y && (!/^\d{4}$/.test(y) || Number(y) < 1950 || Number(y) > new Date().getFullYear()) ? `Year Of Passing is a year from 1950 to ${new Date().getFullYear()}.` : "";
      }}
    />
  );
}
