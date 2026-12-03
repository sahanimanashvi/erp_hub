import { portalLink } from "@/lib/portal-nav";

// next/link for this portal: an in-portal address gets /parent (lib/portal-nav.tsx).
const Link = portalLink("/parent");
export default Link;
