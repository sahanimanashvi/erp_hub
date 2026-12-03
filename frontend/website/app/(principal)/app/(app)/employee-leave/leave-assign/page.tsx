"use client";

/**
 * Employee Leave Assign. No longer in the menu: the form opens from "Assign
 * Leave" on the Leave page (sheet round 9, BUG-92). This address still works.
 */

import { Toast, useToast } from "@principal/components/actions";
import { PageTitle } from "@principal/components/shell/PageTitle";
import { LeaveAssignForm } from "@principal/components/leave/LeaveAssignForm";

export default function LeaveAssignPage() {
  const [toast, notify] = useToast();
  return (
    <div className="w-full space-y-6">
      <PageTitle>{"Employee Leave Assign"}</PageTitle>
      <section className="rounded-2xl border border-slate-100 bg-white p-5 shadow-sm sm:p-6">
        <h2 className="mb-4 border-b border-slate-100 pb-3 text-base font-bold text-ink-900">Leave Assign</h2>
        <LeaveAssignForm notify={notify} />
      </section>
      <Toast message={toast} />
    </div>
  );
}
