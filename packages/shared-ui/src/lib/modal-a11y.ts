"use client";

import { useEffect, useRef } from "react";

/**
 * Keyboard behaviour every modal in the portals is expected to have and none of
 * them had: focus moves INTO the dialog when it opens, Tab cycles inside it,
 * Escape closes it, and focus returns to whatever opened it.
 *
 * Before this, opening the report card, a certificate preview or the change
 * password box left `document.activeElement` outside the dialog, Escape did
 * nothing, and Tab walked on through the page behind the overlay. A
 * keyboard-only user could open any of them and had no keyboard route out.
 *
 * Usage — attach the returned ref to the dialog's outermost element:
 *
 *     const ref = useModalA11y<HTMLDivElement>(onClose);
 *     return <div ref={ref} role="dialog" aria-modal="true">…</div>;
 *
 * `onClose` is read through a ref, so a caller passing a fresh arrow function
 * on every render does not re-run the effect (and does not lose the record of
 * which element to restore focus to).
 */

const FOCUSABLE = [
  "a[href]",
  "button:not([disabled])",
  "input:not([disabled]):not([type='hidden'])",
  "select:not([disabled])",
  "textarea:not([disabled])",
  "[tabindex]:not([tabindex='-1'])",
].join(",");

function focusable(root: HTMLElement): HTMLElement[] {
  return Array.from(root.querySelectorAll<HTMLElement>(FOCUSABLE)).filter(
    // offsetParent is null for anything display:none'd — a hidden control must
    // not swallow the first Tab.
    (el) => el.offsetParent !== null || el === document.activeElement,
  );
}

export function useModalA11y<T extends HTMLElement>(
  onClose: () => void,
  options: { closeOnEscape?: boolean; enabled?: boolean } = {},
) {
  const ref = useRef<T | null>(null);
  const closeRef = useRef(onClose);
  closeRef.current = onClose;
  const escapeEnabled = options.closeOnEscape !== false;
  // `enabled` exists for dialogs that render through a portal behind a
  // `mounted` guard: their first render returns null, so the ref is still null
  // when this effect first runs, and without a dependency that changes when the
  // element finally appears the effect never re-runs and the trap never
  // attaches — focus stays outside and Escape does nothing. Such callers pass
  // their own mounted flag.
  const enabled = options.enabled !== false;

  useEffect(() => {
    if (!enabled) return;
    const node = ref.current;
    if (!node) return;

    // Tell any portal-wide dialog keyboard layer to stand back: this dialog
    // manages focus, Tab and Escape itself, and two managers would fight.
    node.dataset.keyboardManaged = "own";

    // Remember where focus was so it can go back — losing it drops a keyboard
    // user at the top of the document with no idea where they were.
    const returnTo = document.activeElement as HTMLElement | null;

    // Move focus in. Prefer the first real control; fall back to the dialog
    // itself, which needs a tabindex to be focusable at all.
    const first = focusable(node)[0];
    if (first) {
      first.focus();
    } else {
      node.setAttribute("tabindex", "-1");
      node.focus();
    }

    function onKeyDown(e: KeyboardEvent) {
      if (e.key === "Escape" && escapeEnabled) {
        e.stopPropagation();
        closeRef.current();
        return;
      }
      if (e.key !== "Tab" || !node) return;
      const items = focusable(node);
      if (items.length === 0) {
        // Nothing to move to — keep focus on the dialog rather than letting it
        // escape to the page underneath.
        e.preventDefault();
        return;
      }
      const firstItem = items[0]!;
      const lastItem = items[items.length - 1]!;
      const active = document.activeElement;
      // Wrap at both ends, and also catch the case where focus has somehow
      // landed outside the dialog entirely.
      if (e.shiftKey && (active === firstItem || !node.contains(active))) {
        e.preventDefault();
        lastItem.focus();
      } else if (!e.shiftKey && (active === lastItem || !node.contains(active))) {
        e.preventDefault();
        firstItem.focus();
      }
    }

    document.addEventListener("keydown", onKeyDown, true);
    return () => {
      document.removeEventListener("keydown", onKeyDown, true);
      // Only restore if the element is still in the document — a modal opened
      // from a row that has since been removed has nowhere to go back to.
      if (returnTo && document.contains(returnTo)) returnTo.focus();
    };
  }, [escapeEnabled, enabled]);

  return ref;
}
