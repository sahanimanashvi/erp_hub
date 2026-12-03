"use client";

import { Toast, useToast } from "@principal/components/actions";
import { PageHeader } from "@principal/components/ui";
import { OnlineClassesList } from "@principal/components/OnlineClassesList";

/** An old link to All Scheduled Online Classes. The list is on Schedule Online
 *  Class now, under its form (sheet round 9, BUG-29); here it is read-only. */
export default function AllOnlineClassesPage() {
  const [toast, notify] = useToast();
  return (
    <div className="w-full space-y-6">
      <PageHeader title="All Scheduled Online Classes" subtitle="Every online class in the school - running now, still to come, and already held." />
      <OnlineClassesList notify={notify} />
      <Toast message={toast} />
    </div>
  );
}
