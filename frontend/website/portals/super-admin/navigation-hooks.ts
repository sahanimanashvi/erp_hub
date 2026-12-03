"use client";

import { portalHooks } from "@/lib/portal-nav-hooks";

// A client module of its own, so a server page that only redirects can import
// ./navigation without pulling useRouter into the server build.
const hooks = portalHooks("/super-admin");
export const useRouter = hooks.useRouter;
export const usePathname = hooks.usePathname;
