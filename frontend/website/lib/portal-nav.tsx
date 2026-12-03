import NextLink from "next/link";
import { permanentRedirect as nextPermanentRedirect, redirect as nextRedirect } from "next/navigation";
import type { ComponentProps } from "react";

/**
 * Next's Link and navigation, scoped to one portal's path in this app.
 *
 * Every ERP portal used to be its own Next app, and on one origin each was
 * built with a basePath (/student, /staff, ...). Now they are route groups of
 * this one app — app/(student)/student/... — and a basePath is per app, not
 * per route. These wrappers do what it did, for one portal: an in-portal
 * address ("/dashboard") gets the portal's path ("/student/dashboard"), and
 * usePathname() returns the address without it. So the portals' code, written
 * against its own root, did not change; each one imports Link and navigation
 * from portals/<name>/ instead of from next.
 *
 * Left alone: addresses that are not root paths ("?tab=2", "#top",
 * "https://..."), and ones already under the portal's path.
 *
 * The hooks are in portal-nav-hooks.ts: a server page that only redirects must
 * not import useRouter, even unused, or Next refuses to build it.
 */
export function inPortal(base: string, href: string): string {
  if (!href.startsWith("/") || href.startsWith("//")) return href;
  if (href === base || href.startsWith(`${base}/`) || href.startsWith(`${base}?`) || href.startsWith(`${base}#`)) return href;
  return href === "/" ? base : `${base}${href}`;
}

type Href = ComponentProps<typeof NextLink>["href"];

function hrefInPortal(base: string, href: Href): Href {
  if (typeof href === "string") return inPortal(base, href);
  return href.pathname ? { ...href, pathname: inPortal(base, href.pathname) } : href;
}

export function portalLink(base: string) {
  return function Link({ href, as, ...rest }: ComponentProps<typeof NextLink>) {
    return <NextLink href={hrefInPortal(base, href)} as={as === undefined ? as : hrefInPortal(base, as)} {...rest} />;
  };
}

export function portalRedirects(base: string) {
  const redirect: typeof nextRedirect = (url, type) => nextRedirect(inPortal(base, url), type);
  const permanentRedirect: typeof nextPermanentRedirect = (url, type) => nextPermanentRedirect(inPortal(base, url), type);
  return { redirect, permanentRedirect };
}
