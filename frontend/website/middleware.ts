import { NextResponse, type NextRequest } from "next/server";

import { SUBDOMAINS, adminOrigin, platformOrigin, siteOfHost } from "@/lib/sites";

/**
 * Every school at its own address (lib/sites.ts). Does nothing unless
 * NEXT_PUBLIC_SCHOOL_SUBDOMAINS=1.
 *
 *   green-valley.<domain>   the school's sign-in (/login), its portals, and
 *                           everything else is the school's public website,
 *                           rendered by the school-site app behind this one
 *   admin.<domain>          the super admin console and its sign-in, nothing else
 *   <domain>                the platform's own site; /super-admin moves to admin.
 *
 * nginx sends `*.<domain>` and `admin.<domain>` here. This app is then the one
 * door for every address, and the school-site app sits behind it.
 */

// Pages a school's address (and the administrators') shows in its own plain
// layout, app/(school): its sign-in, and the password pages, so a reset link
// opens on the address it was asked for. Never addressed by their own names.
const OWN_PAGES: Record<string, string> = {
  "/login": "/school-login",
  "/forgot-password": "/school-forgot-password",
  "/reset-password": "/school-reset-password",
  // The school's public admission enquiry form (no sign-in).
  "/apply": "/school-apply",
};
// A school's alone: the administrators' address takes no admission enquiries.
const SCHOOL_ONLY_PAGES = new Set(["/apply"]);
const OWN_PAGE_NAMES = /^\/school-(?:login|forgot-password|reset-password|apply)(?:\/|$)/;
// What this app serves on a school's address: the portals and what they load.
const SCHOOL_APP =
  /^\/(?:app|staff|student|parent|api|_next|ai-lab|master|ai-tutor|kids|maths-10|site-canvas|site-preview)(?:\/|$)/;
// The platform's own pages, reached from a school's sign-in.
const PLATFORM_PAGES = /^\/demo(?:\/|$)/;
const ADMIN_APP = /^\/(?:super-admin|api|_next)(?:\/|$)/;
// This app's own files (/skolarbot-lockup.webp, /favicon.ico). Not robots or
// a sitemap: on a school's address those are its website's.
const FILE = /\.(?:webp|png|jpe?g|svg|ico|gif|avif|woff2?|css|js|json|webmanifest|mp4|webm)$/i;

// The school-site app, where next.config.mjs finds it. SCHOOL_SITE_PROXY=off when
// it does not run here (a local setup): a school's address then opens its sign-in.
const SCHOOL_SITE =
  process.env.SCHOOL_SITE_URL || process.env.SCHOOL_SITE_UPSTREAM || "http://127.0.0.1:3006";
const SCHOOL_SITE_OFF = process.env.SCHOOL_SITE_PROXY === "off";

/** This request's own origin, as the browser sees it (TLS ends at nginx). */
function here(req: NextRequest, host: string): string {
  const proto = req.headers.get("x-forwarded-proto")?.split(",")[0]?.trim() || req.nextUrl.protocol.replace(/:$/, "");
  return `${proto}://${host}`;
}

export function middleware(req: NextRequest) {
  if (!SUBDOMAINS) return NextResponse.next();
  const host = req.headers.get("host") ?? "";
  const site = siteOfHost(host);
  const { pathname, search } = req.nextUrl;
  // The same answer on every address: index nothing (app/robots.ts).
  if (pathname === "/robots.txt") return NextResponse.next();

  if (OWN_PAGES[pathname] && (site.kind === "school" || (site.kind === "admin" && !SCHOOL_ONLY_PAGES.has(pathname)))) {
    return NextResponse.rewrite(new URL(`${OWN_PAGES[pathname]}${search}`, req.url));
  }

  if (site.kind === "school") {
    if (pathname.startsWith("/super-admin")) {
      return NextResponse.redirect(`${adminOrigin()}${pathname}${search}`);
    }
    if (PLATFORM_PAGES.test(pathname)) {
      return NextResponse.redirect(`${platformOrigin()}${pathname}${search}`);
    }
    if (SCHOOL_APP.test(pathname) || FILE.test(pathname)) return NextResponse.next();
    if (SCHOOL_SITE_OFF) return NextResponse.redirect(`${here(req, host)}/login`);
    // The school's public website. The proxy passes this Host on as
    // X-Forwarded-Host, which is how the renderer knows which school it is.
    return NextResponse.rewrite(new URL(`${pathname}${search}`, SCHOOL_SITE));
  }

  if (site.kind === "admin") {
    if (pathname === "/") return NextResponse.redirect(`${here(req, host)}/super-admin`);
    // The console's own sign-in form knows nothing of authenticator codes; the
    // address's /login does (components/RealLogin.tsx).
    if (pathname === "/super-admin/login") return NextResponse.redirect(`${here(req, host)}/login`);
    if (ADMIN_APP.test(pathname) || FILE.test(pathname)) return NextResponse.next();
    return NextResponse.redirect(`${platformOrigin()}${pathname}${search}`);
  }

  // The platform's own address (and any other): the console lives on admin.
  if (site.kind === "platform" && pathname.startsWith("/super-admin")) {
    return NextResponse.redirect(`${adminOrigin()}${pathname}${search}`);
  }
  if (OWN_PAGE_NAMES.test(pathname)) {
    return NextResponse.redirect(`${here(req, host)}${pathname.replace("/school-", "/")}${search}`);
  }
  return NextResponse.next();
}

export const config = {
  // Not the build's own static files: they are the same on every address.
  matcher: ["/((?!_next/static|_next/image).*)"],
};
