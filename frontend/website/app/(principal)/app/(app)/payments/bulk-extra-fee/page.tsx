"use client";

import { FeeStudentForm } from "@principal/components/FeeStudentForm";

export default function BulkExtraFeePage() {
  return (
    <FeeStudentForm
      title="Add Extra Fee"
      banner="Please Select Student or Class Details Carefully. Once Extra payment applied cannot be reverted back."
      feeCardTitle="Select Fee Type, Month and Amount"
      amountLabel="Fee Amount"
      action="extra-fee"
      successText="Extra fee added to existing fee ✓"
    />
  );
}
