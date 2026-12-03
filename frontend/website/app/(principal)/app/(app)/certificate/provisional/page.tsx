"use client";

import { CertificateForm } from "@principal/components/CertificateForm";

export default function ProvisionalCertificatePage() {
  return (
    <CertificateForm
      heading="Provisional Certificate"
      audience="student"
      certType="provisional"
      fields={[
        { key: "referenceNo", label: "Reference No", required: true },
        { key: "examPassed", label: "Examination Passed", required: true },
        { key: "result", label: "Result / Division" },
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
