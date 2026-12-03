"use client";

import { usePathname } from "next/navigation";
import { Header } from "./Header";
import { Footer } from "./Footer";
import { SupportBar } from "./SupportBar";
import { BookDemoStickyBar } from "@/components/BookDemoCta";

/**
 * Picks which nav/footer a route gets.
 *
 * The 2026 redesign brings its own sticky nav, its own footer and a fixed
 * WhatsApp button, so those routes must NOT also get the current Header,
 * Footer and SupportBar — otherwise the preview shows two navigation bars
 * stacked and neither design can be judged.
 *
 * This exists because the root layout renders chrome for every route, and a
 * nested layout can only ADD to it, never remove it. Temporary scaffolding:
 * when the redesign takes over `/`, the old chrome goes and this component
 * collapses to nothing.
 *
 * The pb-24 that clears the pinned SupportBar lives here rather than on
 * <body>, so redesign routes don't carry padding for a bar they never render.
 */
// /admin is the key-gated marketing dashboard and /blog-admin the blog writers'
// editor: both draw their own header and no footer, so they belong in this list
// too even though they are not redesign pages.
// "/" matches exactly (the startsWith test below can never match "//").
const REDESIGN_ROUTES = ["/", "/apps", "/admin", "/blog-admin"];

export function Chrome({ children }: { children: React.ReactNode }) {
  const pathname = usePathname() ?? "";
  const bringsItsOwn = REDESIGN_ROUTES.some(
    (r) => pathname === r || pathname.startsWith(`${r}/`),
  );

  if (bringsItsOwn) return <main>{children}</main>;

  return (
    <div className="pb-24 xl:pb-28">
      <Header />
      <main>{children}</main>
      <Footer />
      {pathname === "/demo" ? (
        // On phones /demo pins "Book a guided demo" instead of the support
        // strip; two bars stacked would eat a fifth of the screen.
        <>
          <div className="hidden sm:block">
            <SupportBar />
          </div>
          <BookDemoStickyBar />
        </>
      ) : (
        <SupportBar />
      )}
    </div>
  );
}
