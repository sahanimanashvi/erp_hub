import { portalLink } from "@/lib/portal-nav";

// next/link for this portal: an in-portal address gets /app (lib/portal-nav.tsx).
const Link = portalLink("/app");
export default Link;
