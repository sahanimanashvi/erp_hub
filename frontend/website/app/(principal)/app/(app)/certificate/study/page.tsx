"use client";

import { CertificateForm } from "@principal/components/CertificateForm";

export default function StudyCertificatePage() {
  return (
    <CertificateForm
      heading="Study Certificate"
      audience="student"
      certType="study"
      fields={[
        { key: "referenceNo", label: "Reference No", required: true },
        { key: "classStudied", label: "Class Studied", required: true },
        // The school's sessions, chosen (Principal BUG-127).
        { key: "fromSession", label: "From Session", type: "select", options: "sessions", required: true },
        { key: "toSession", label: "To Session", type: "select", options: "sessions", required: true },
        { key: "purpose", label: "Purpose", required: true },
      ]}
      check={(v) => (v.fromSession && v.toSession && v.toSession < v.fromSession ? "To Session cannot be before From Session." : "")}
    />
  );
}
