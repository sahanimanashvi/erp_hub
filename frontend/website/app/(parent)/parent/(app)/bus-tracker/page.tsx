import { redirect } from "@parent/navigation";

/**
 * The Bus Tracker repeated Transport's route, stops, vehicle and driver, each
 * page with its own gaps (Parent BUG-090, BUG-091). They are one page now: this
 * address opens Transport, so old links and bookmarks still land.
 */
export default function BusTrackerPage() {
  redirect("/transport");
}
