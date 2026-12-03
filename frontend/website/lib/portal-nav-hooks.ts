import { usePathname as useNextPathname, useRouter as useNextRouter } from "next/navigation";
import { useMemo } from "react";
import { inPortal } from "./portal-nav";

/**
 * useRouter and usePathname for one portal (see portal-nav.tsx): the router
 * adds the portal's path, usePathname drops it. Imported only by each portal's
 * "use client" navigation-hooks.ts.
 */
export function portalHooks(base: string) {
  function useRouter(): ReturnType<typeof useNextRouter> {
    const router = useNextRouter();
    return useMemo(
      () => ({
        ...router,
        push: (href, options) => router.push(inPortal(base, href), options),
        replace: (href, options) => router.replace(inPortal(base, href), options),
        prefetch: (href, options) => router.prefetch(inPortal(base, href), options),
      }),
      [router],
    );
  }

  function usePathname(): string {
    const pathname = useNextPathname() ?? "";
    if (pathname === base) return "/";
    return pathname.startsWith(`${base}/`) ? pathname.slice(base.length) : pathname;
  }

  return { useRouter, usePathname };
}
