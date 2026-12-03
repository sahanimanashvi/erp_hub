"use client";

/**
 * Add Employee Leave. No longer in the menu: the form opens from "Add Employee
 * Leave" on the Leave page (sheet round 9, BUG-97). This address still works.
 */

import { Toast, useToast } from "@principal/components/actions";
import { PageTitle } from "@principal/components/shell/PageTitle";
import { AddEmployeeLeaveForm } from "@principal/components/leave/AddEmployeeLeaveForm";

export default function AddLeavePage() {
  const [toast, notify] = useToast();
  return (
    <div className="w-full space-y-6">
      <PageTitle>{"Add Employee Leave"}</PageTitle>
      <section className="rounded-2xl border border-slate-100 bg-white p-5 shadow-sm sm:p-6">
        <h2 className="mb-4 border-b border-slate-100 pb-3 text-base font-bold text-ink-900">Add Employee Leave</h2>
        <AddEmployeeLeaveForm notify={notify} />
      </section>
      <Toast message={toast} />
    </div>
  );
}
