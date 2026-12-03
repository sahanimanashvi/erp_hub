"use client";

import { CertificateForm } from "@principal/components/CertificateForm";

export default function SalaryCertificatePage() {
  return (
    <CertificateForm
      heading="Salary Certificate"
      audience="employee"
      certType="salary"
      fields={[
        { key: "referenceNo", label: "Reference No", required: true },
        // From the staff list and the employee's own record, not typed (Principal BUG-124).
        { key: "designation", label: "Designation", type: "select", options: "designations", required: true, fill: "designation" },
        { key: "monthlySalary", label: "Monthly Salary", type: "number", required: true },
        { key: "period", label: "Period" },
        { key: "purpose", label: "Purpose", required: true },
      ]}
    />
  );
}
