import { portalRedirects } from "@/lib/portal-nav";

// next/navigation for this portal: router and redirect add /super-admin, usePathname
// drops it (lib/portal-nav.tsx). Everything else is Next's own.
export * from "next/navigation";
export { useRouter, usePathname } from "./navigation-hooks";
const { redirect, permanentRedirect } = portalRedirects("/super-admin");
export { redirect, permanentRedirect };
