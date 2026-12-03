"use client";

/**
 * A guard for long forms with an explicit Save.
 *
 * Setup → General, Grading, Print Header/Footer, Roles and Certificate
 * Templates are screens you fill in for minutes and then save. Leaving one
 * half-filled — a sidebar click, a reload, closing the tab — threw the work
 * away without a word. This asks first.
 *
 * Two exits to cover, because they are different mechanisms:
 *
 *  * Leaving the site (reload, close, back out of the app) → `beforeunload`,
 *    which is the only hook the browser gives us and which shows its own
 *    wording; a returned string is enough to trigger it.
 *  * Navigating inside the app → an App Router `<Link>` is an anchor click, so
 *    a capture-phase listener can confirm and cancel it before the router sees
 *    it. Anything that navigates programmatically is not covered, which is why
 *    `confirmLeave()` is exported for those call sites.
 *
 * Usage:
 *
 *     const dirty = JSON.stringify(form) !== JSON.stringify(saved);
 *     useUnsavedChanges(dirty);
 */

import { useEffect } from "react";

export const UNSAVED_MESSAGE =
  "You have unsaved changes on this page. Leave without saving?";

export function useUnsavedChanges(dirty: boolean, message = UNSAVED_MESSAGE): void {
  useEffect(() => {
    if (!dirty) return;

    const onBeforeUnload = (e: BeforeUnloadEvent) => {
      e.preventDefault();
      // Legacy browsers need the assignment; modern ones show their own text.
      e.returnValue = message;
      return message;
    };

    const onClick = (e: MouseEvent) => {
      if (e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
      const target = e.target as Element | null;
      const anchor = target?.closest?.("a[href]") as HTMLAnchorElement | null;
      if (!anchor) return;
      const href = anchor.getAttribute("href") ?? "";
      if (!href || href.startsWith("#") || anchor.target === "_blank" || anchor.hasAttribute("download")) return;
      const url = new URL(anchor.href, window.location.href);
      if (url.origin !== window.location.origin) return;
      if (url.pathname === window.location.pathname) return;
      if (!window.confirm(message)) {
        e.preventDefault();
        e.stopPropagation();
      }
    };

    window.addEventListener("beforeunload", onBeforeUnload);
    // Capture, so the confirmation happens before the router's own handler.
    document.addEventListener("click", onClick, true);
    return () => {
      window.removeEventListener("beforeunload", onBeforeUnload);
      document.removeEventListener("click", onClick, true);
    };
  }, [dirty, message]);
}

/** For code that navigates itself (router.push) rather than through a link. */
export function confirmLeave(dirty: boolean, message = UNSAVED_MESSAGE): boolean {
  return !dirty || window.confirm(message);
}
