"use client";

import { CertificateForm } from "@principal/components/CertificateForm";

export default function InsuranceCertificatePage() {
  return (
    <CertificateForm
      heading="Insurance Certificate"
      audience="student"
      certType="insurance"
      fields={[
        { key: "referenceNo", label: "Reference No", required: true },
        // Chosen, and filled from the student, not typed (Principal BUG-123).
        { key: "className", label: "Class / Section", type: "select", options: "classSections", required: true, fill: "classSection" },
        { key: "schemeName", label: "Insurance / Scheme Name", required: true },
        { key: "policyNo", label: "Policy No" },
        { key: "sumAssured", label: "Sum Assured (₹)", type: "number" },
        { key: "validTill", label: "Valid Till", type: "date", required: true },
        { key: "purpose", label: "Purpose", required: true },
      ]}
    />
  );
}
