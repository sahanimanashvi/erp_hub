"use client";

import { CertificateForm } from "@principal/components/CertificateForm";

export default function SchoolLeavingCertificatePage() {
  return (
    <CertificateForm
      heading="Transfer Certificate (TC)"
      audience="student"
      certType="transfer"
      fields={[
        { key: "referenceNo", label: "Reference No", required: true },
        // From the student's record once picked, still editable (Principal BUG-131).
        { key: "enrollmentNumber", label: "Enrollment Number", required: true, fill: "enrollment" },
        { key: "penNumber", label: "PEN Number", required: true, fill: "pen" },
        { key: "aaparNumber", label: "AAPAR Number", required: true, fill: "apaar" },
        { key: "guardianRelation", label: "Guardian Relation", type: "select", options: ["Father", "Mother", "Guardian"], fill: "guardianRelation" },
        { key: "qualifiedHigher", label: "Candidate Qualified For Higher Classes", type: "select", options: ["Yes", "No"], required: true },
        { key: "admissionDate", label: "Admission Date", type: "date", required: true, notFuture: true, fill: "admissionDate" },
        { key: "leavingDate", label: "Leaving Date", type: "date", required: true, notBefore: "admissionDate" },
        { key: "totalWorkingDays", label: "Total Working Days", type: "number", count: true },
        { key: "totalPresent", label: "Total Present", type: "number", count: true },
        { key: "extraActivity", label: "Extra Activity(If Any)" },
        { key: "candidateCharacter", label: "Candidate Character", required: true },
        // Printed on the certificate, and required by the API (Parent BUG-112).
        { key: "leavingReason", label: "Leaving Reason", required: true },
        { key: "dueAmount", label: "Due Amount(If any)", type: "number" },
      ]}
      check={(v) => {
        const total = Number(v.totalWorkingDays || 0), present = Number(v.totalPresent || 0);
        return v.totalPresent && v.totalWorkingDays && present > total ? `Total Present (${present}) cannot be more than Total Working Days (${total}).` : "";
      }}
    />
  );
}
