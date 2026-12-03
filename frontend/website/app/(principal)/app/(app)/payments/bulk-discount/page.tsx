"use client";

import { FeeStudentForm } from "@principal/components/FeeStudentForm";

export default function BulkDiscountPage() {
  return (
    <FeeStudentForm
      title="Bulk Concession"
      banner="Please Select Student or Class Details Carefully. Once Discount applied cannot be reverted back."
      feeCardTitle="Select Fee Type And Discount Amount"
      amountLabel="Fee Amount"
      action="discount"
      successText="Bulk discount applied ✓"
    />
  );
}
