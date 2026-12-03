import { notFound } from "next/navigation";

// Any /parent address no page serves: the portal's own 404 (../not-found.tsx),
// with a way back into the portal, not the website's.
export default function MissingParentPage() {
  notFound();
}
