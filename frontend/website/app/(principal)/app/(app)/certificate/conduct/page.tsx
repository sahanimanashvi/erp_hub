"use client";

import { CertificateForm } from "@principal/components/CertificateForm";

export default function ConductCertificatePage() {
  return (
    <CertificateForm
      heading="Conduct Certificate"
      audience="student"
      certType="conduct"
      fields={[
        { key: "referenceNo", label: "Reference No", required: true },
        // A period that has happened: both dates asked for, neither ahead of today (BUG-125, BUG-130).
        { key: "periodFrom", label: "Period From", type: "date", required: true, notFuture: true },
        { key: "periodTo", label: "Period To", type: "date", required: true, notFuture: true, notBefore: "periodFrom" },
        { key: "conduct", label: "Conduct", required: true },
        { key: "purpose", label: "Purpose", required: true },
      ]}
    />
  );
}
