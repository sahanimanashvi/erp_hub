import { redirect } from "@principal/navigation";

/**
 * Scheduled Services is the Scheduled tab of Maintenance now (Principal
 * BUG-120), so old links and bookmarks open that tab.
 */
export default function ScheduledServicesRedirect() {
  redirect("/service-requests?tab=scheduled");
}
