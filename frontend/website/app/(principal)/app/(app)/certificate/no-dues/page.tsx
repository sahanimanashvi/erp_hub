"use client";

import { CertificateForm } from "@principal/components/CertificateForm";

export default function NoDuesCertificatePage() {
  return (
    <CertificateForm
      heading="No Dues Certificate"
      audience="student"
      certType="fee"
      fields={[
        { key: "referenceNo", label: "Reference No", required: true },
        { key: "session", label: "Session", type: "select", options: "sessions" },
        { key: "dueAmount", label: "Due Amount", type: "number" },
        { key: "purpose", label: "Purpose", required: true },
      ]}
    />
  );
}
