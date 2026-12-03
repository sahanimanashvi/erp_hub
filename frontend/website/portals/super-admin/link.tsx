import { portalLink } from "@/lib/portal-nav";

// next/link for this portal: an in-portal address gets /super-admin (lib/portal-nav.tsx).
const Link = portalLink("/super-admin");
export default Link;
