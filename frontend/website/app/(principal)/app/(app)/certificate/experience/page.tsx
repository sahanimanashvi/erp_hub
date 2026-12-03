"use client";

import { CertificateForm } from "@principal/components/CertificateForm";

export default function ExperienceCertificatePage() {
  return (
    <CertificateForm
      heading="Experience Certificate"
      audience="employee"
      certType="experience"
      fields={[
        { key: "referenceNo", label: "Reference No", required: true },
        { key: "designation", label: "Designation", type: "select", options: "designations", required: true, fill: "designation" },
        { key: "fromDate", label: "From Date", type: "date", required: true, notFuture: true },
        { key: "toDate", label: "To Date", type: "date", required: true, notFuture: true, notBefore: "fromDate" },
        { key: "conduct", label: "Conduct" },
        { key: "purpose", label: "Purpose", required: true },
      ]}
    />
  );
}
