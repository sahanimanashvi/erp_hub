"use client";

import { ParentLoginSearch } from "@principal/components/ParentLoginSearch";

// Students > Parent Logins: the one screen for creating, resetting and
// disabling parent logins (Create Parent Login was merged into it).
export default function ParentLoginManagePage() {
  return <ParentLoginSearch heading="Parent App Logins" />;
}
