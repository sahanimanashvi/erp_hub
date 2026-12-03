"use client";

import { Toast, useToast } from "@principal/components/actions";
import { PageTitle } from "@principal/components/shell/PageTitle";
import { StudyDocumentForm } from "@principal/components/StudyDocumentForm";

/** An old link to Create Study Document: the form opens as a pop-up on View
 *  Study Document now (sheet round 9, BUG-25); this page still shows it. */
export default function CreateStudyDocumentPage() {
  const [toast, notify] = useToast();
  return (
    <div className="w-full space-y-6">
      <PageTitle>{"Create Study Document"}</PageTitle>
      <StudyDocumentForm notify={notify} />
      <Toast message={toast} />
    </div>
  );
}
