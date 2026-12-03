"use client";

import { CertificateForm } from "@principal/components/CertificateForm";

export default function BonafideCertificatePage() {
  return (
    <CertificateForm
      heading="Bonafide Certificate"
      audience="student"
      certType="bonafide"
      fields={[
        { key: "referenceNo", label: "Reference No", required: true },
        { key: "dob", label: "DOB", type: "date", required: true, notFuture: true, fill: "dob" },
        { key: "rollNo", label: "Roll No", required: true, fill: "rollNo" },
        { key: "purpose", label: "Purpose", required: true },
      ]}
    />
  );
}
