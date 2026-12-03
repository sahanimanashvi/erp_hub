import { portalLink } from "@/lib/portal-nav";

// next/link for this portal: an in-portal address gets /student (lib/portal-nav.tsx).
const Link = portalLink("/student");
export default Link;
