"use client";

/**
 * What a dialog owes a keyboard.
 *
 * The portal's modals rendered on top of the page and left the keyboard behind:
 * focus stayed on whatever button opened them, Tab walked straight out into the
 * page underneath (which a screen reader still reads, because the dialog is only
 * visually on top), Escape did nothing, and closing the dialog dropped focus on
 * <body> so the next Tab started again from the top of the document.
 *
 * `useFocusTrap` gives a dialog the four behaviours it needs:
 *
 *  1. focus moves into the dialog when it opens (its first control, or the
 *     dialog itself if it has none);
 *  2. Tab and Shift+Tab cycle within it and never reach the page behind;
 *  3. Escape closes it;
 *  4. focus returns to the element that opened it.
 *
 * Usage:
 *
 *     const ref = useRef<HTMLDivElement>(null);
 *     useFocusTrap(ref, onClose);
 *     return <div ref={ref} role="dialog" aria-modal="true" aria-label={title}>…</div>;
 */

import { useEffect, useRef, type RefObject } from "react";

const FOCUSABLE = [
  "a[href]",
  "button:not([disabled])",
  "input:not([disabled]):not([type='hidden'])",
  "select:not([disabled])",
  "textarea:not([disabled])",
  "summary",
  "[tabindex]:not([tabindex='-1'])",
].join(",");

function focusable(root: HTMLElement): HTMLElement[] {
  return Array.from(root.querySelectorAll<HTMLElement>(FOCUSABLE)).filter(
    (el) => el.offsetWidth > 0 || el.offsetHeight > 0 || el === document.activeElement,
  );
}

export function useFocusTrap(
  ref: RefObject<HTMLElement | null>,
  onClose?: () => void,
): void {
  // Read through a ref so the handler always calls the CURRENT onClose while the
  // effect itself runs once per dialog.
  const closeRef = useRef(onClose);
  closeRef.current = onClose;

  useEffect(() => {
    const root = ref.current;
    if (!root) return;
    const opener = document.activeElement as HTMLElement | null;

    // Tell the shell's portal-wide dialog keyboard layer (components/shell/
    // ModalKeyboard.tsx) to keep its hands off: this dialog manages focus,
    // Tab and Escape itself, and two managers would fight over them.
    root.dataset.keyboardManaged = "own";

    const first = focusable(root)[0];
    if (first) first.focus();
    else {
      root.tabIndex = -1;
      root.focus();
    }

    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape" && closeRef.current) {
        e.stopPropagation();
        closeRef.current();
        return;
      }
      if (e.key !== "Tab") return;
      const items = focusable(root);
      if (items.length === 0) {
        e.preventDefault();
        return;
      }
      const firstItem = items[0]!;
      const lastItem = items[items.length - 1]!;
      const active = document.activeElement as HTMLElement | null;
      // Wrap at the ends, and pull focus back in if it escaped the dialog.
      if (!active || !root.contains(active)) {
        e.preventDefault();
        (e.shiftKey ? lastItem : firstItem).focus();
      } else if (e.shiftKey && active === firstItem) {
        e.preventDefault();
        lastItem.focus();
      } else if (!e.shiftKey && active === lastItem) {
        e.preventDefault();
        firstItem.focus();
      }
    };

    document.addEventListener("keydown", onKeyDown, true);
    return () => {
      document.removeEventListener("keydown", onKeyDown, true);
      // Back to whatever opened the dialog, so the next Tab carries on from
      // there instead of restarting at the top of the page.
      if (opener && document.contains(opener)) opener.focus();
    };
    // Runs once per dialog: re-running on a new onClose identity would yank
    // focus back to the first field mid-typing.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ref]);
}
