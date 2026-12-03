"use client";

import { ParentLoginSearch } from "@principal/components/ParentLoginSearch";

// Kept so links and bookmarks to the old Create Parent Login screen still work:
// it is the merged Parent Logins screen, opened on the families without a login.
export default function CreateParentLoginPage() {
  return <ParentLoginSearch heading="Parent App Logins" initialShow="without" />;
}
