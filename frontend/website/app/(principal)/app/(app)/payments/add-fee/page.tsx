"use client";

import { FeeStudentForm } from "@principal/components/FeeStudentForm";

export default function AddFeePaymentPage() {
  return (
    <FeeStudentForm
      title="Record Payment"
      banner="Please Select Student or Class Details Carefully !!"
      feeCardTitle="Select Fee Type And Amount"
      amountLabel="Fee Amount"
      action="payment"
      successText="Fee payment created ✓"
    />
  );
}
