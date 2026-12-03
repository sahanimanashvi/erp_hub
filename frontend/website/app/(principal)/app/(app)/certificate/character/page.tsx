"use client";

import { CertificateForm } from "@principal/components/CertificateForm";

export default function CharacterCertificatePage() {
  return (
    <CertificateForm
      heading="Character Certificate"
      audience="student"
      certType="character"
      fields={[
        { key: "referenceNo", label: "Reference No", required: true },
        { key: "dob", label: "DOB", type: "date", required: true, notFuture: true, fill: "dob" },
        // From the student's record once picked (Principal BUG-126).
        { key: "rollNo", label: "Roll No", required: true, fill: "rollNo" },
        { key: "character", label: "Character / Conduct", required: true },
        { key: "purpose", label: "Purpose", required: true },
      ]}
    />
  );
}
