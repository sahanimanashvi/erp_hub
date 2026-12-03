// Shown the instant a route is requested, so navigation responds even while
// the page's chunk and data are still in flight.
import { PageSkeleton } from "@skolar/ui";

export default function Loading() {
  return <PageSkeleton tiles={3} />;
}
