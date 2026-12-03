"use client";

/**
 * Modal behaviour every dialog in the portal is expected to have.
 *
 * The certificate preview had none of it: Escape did not close it (verified
 * twice), and the body kept scrolling behind it — the page could be scrolled
 * away under an open dialog. Focus was never trapped either, so tabbing walked
 * out of the dialog into the page it was covering.
 *
 * `dismissible` is a parameter rather than an assumption: the payment modal
 * must deliberately refuse to close mid-payment, and that is correct — a
 * half-finished payment should not be dismissable by a stray keypress.
 */

import { useEffect, type RefObject } from "react";

const FOCUSABLE =
  'a[href],button:not([disabled]),textarea:not([disabled]),input:not([disabled]),select:not([disabled]),[tabindex]:not([tabindex="-1"])';

export function useModalBehaviour(
  ref: RefObject<HTMLElement | null>,
  onClose: () => void,
  { dismissible = true }: { dismissible?: boolean } = {},
) {
  // Lock the page behind the dialog. Restores whatever overflow was there
  // before rather than hardcoding "visible", so nested dialogs unwind cleanly.
  useEffect(() => {
    const previous = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      document.body.style.overflow = previous;
    };
  }, []);

  // Move focus into the dialog on open and hand it back on close, so a keyboard
  // user is not left tabbing through the page underneath.
  useEffect(() => {
    const opener = document.activeElement as HTMLElement | null;
    const first = ref.current?.querySelector<HTMLElement>(FOCUSABLE);
    (first ?? ref.current)?.focus?.();
    return () => opener?.focus?.();
  }, [ref]);

  // Escape closes; Tab cycles within the dialog.
  useEffect(() => {
    function onKeyDown(e: KeyboardEvent) {
      if (e.key === "Escape") {
        if (!dismissible) return;
        e.stopPropagation();
        onClose();
        return;
      }
      if (e.key !== "Tab") return;
      const nodes = Array.from(ref.current?.querySelectorAll<HTMLElement>(FOCUSABLE) ?? [])
        .filter((n) => n.offsetParent !== null);
      if (nodes.length === 0) return;
      const first = nodes[0]!;
      const last = nodes[nodes.length - 1]!;
      const active = document.activeElement;
      if (e.shiftKey && (active === first || !ref.current?.contains(active))) {
        e.preventDefault();
        last.focus();
      } else if (!e.shiftKey && active === last) {
        e.preventDefault();
        first.focus();
      }
    }
    document.addEventListener("keydown", onKeyDown, true);
    return () => document.removeEventListener("keydown", onKeyDown, true);
  }, [ref, onClose, dismissible]);
}
