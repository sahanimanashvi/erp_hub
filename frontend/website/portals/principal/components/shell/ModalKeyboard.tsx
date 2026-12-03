"use client";

import { useEffect } from "react";

/**
 * What every dialog in the portal owes a keyboard — applied from the shell, once,
 * instead of thirty times.
 *
 * The shared `Dialog` in components/actions.tsx uses `useFocusTrap`, but most of
 * the portal's modals are hand-rolled `<div role="dialog">` overlays written per
 * screen (Add Student, Add Class, Add Subject, Add Fee Head, the class Sections
 * sheet, Add Exam, …). Those left the keyboard behind entirely: opening one kept
 * focus on the page underneath, Tab walked straight out into the page the overlay
 * only *visually* covers, Escape did nothing, and closing it dropped focus on
 * <body>, so the next Tab restarted at the top of the document.
 *
 * This watches for a dialog appearing anywhere in the document and gives it the
 * four behaviours it needs:
 *
 *  1. focus moves in when it opens (unless an `autoFocus` field already took it);
 *  2. Tab and Shift+Tab cycle inside it and never reach the page behind;
 *  3. Escape closes it;
 *  4. focus returns to whatever opened it.
 *
 * (3) is the only indirect one. A generic layer cannot call a component's
 * `onClose`, so it performs the dialog's OWN close action instead: it presses the
 * dialog's close button, or its Cancel, or its backdrop — every overlay here
 * paints a backdrop whose click handler is that same `onClose`. It waits a beat
 * first, so a dialog that already handles Escape itself wins and nothing closes
 * twice. A dialog with no close affordance at all is left alone.
 *
 * A dialog that manages its own keyboard (via `useFocusTrap` or shared-ui's
 * `useModalA11y`, both of which stamp `data-keyboard-managed="own"`) is skipped
 * entirely, so the two never fight.
 */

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

function shown(el: HTMLElement): boolean {
  return el.offsetWidth > 0 || el.offsetHeight > 0;
}

/** Every open dialog, in DOM order (last = topmost). */
function openDialogs(): HTMLElement[] {
  return Array.from(document.querySelectorAll<HTMLElement>('[role="dialog"]')).filter(shown);
}

/**
 * A dialog that runs its own trap. Read late, never cached: the mark is set from
 * the dialog's effect, which may not have run yet when this layer first notices
 * the element in the DOM.
 */
function ownsItsKeyboard(el: HTMLElement): boolean {
  return el.dataset.keyboardManaged === "own";
}

/**
 * Press whatever this dialog offers as "get me out of here", in the order a
 * person would reach for it. Returns false when it offers nothing.
 */
function pressClose(d: HTMLElement): boolean {
  const buttons = Array.from(d.querySelectorAll<HTMLElement>("button"));
  const named = buttons.find((b) => /^close\b/i.test(b.getAttribute("aria-label") || ""));
  const texted = buttons.find((b) => /^(cancel|close|discard|not now)$/i.test((b.textContent || "").trim()));
  // The backdrop: an absolutely-positioned direct child covering the dialog box,
  // which every overlay in the portal wires to its own onClose.
  const backdrop = Array.from(d.children).find((c) => {
    const el = c as HTMLElement;
    return (
      getComputedStyle(el).position === "absolute" &&
      el.offsetWidth >= d.offsetWidth * 0.9 &&
      el.offsetHeight >= d.offsetHeight * 0.9
    );
  }) as HTMLElement | undefined;
  const target = named ?? texted ?? backdrop;
  if (!target) return false;
  target.click();
  return true;
}

export function ModalKeyboard() {
  useEffect(() => {
    // Dialogs currently open, innermost last, each with the element that opened it.
    let stack: { el: HTMLElement; opener: HTMLElement | null }[] = [];
    let queued = 0;

    // The last control focused OUTSIDE any dialog — i.e. the thing that opened
    // the next one. Reading document.activeElement when the dialog appears is
    // too late: most of these dialogs put `autoFocus` on their first field, and
    // React applies it while committing, before this layer gets a look in. That
    // would record a field inside the dialog as its own opener, and closing it
    // would drop focus on <body> with nowhere to go back to.
    let lastOutside: HTMLElement | null = null;
    const onFocusIn = (e: FocusEvent) => {
      const el = e.target as HTMLElement | null;
      if (!el || el === document.body || typeof el.closest !== "function") return;
      if (el.closest('[role="dialog"]')) return;
      lastOutside = el;
    };
    document.addEventListener("focusin", onFocusIn, true);

    const sync = () => {
      const open = openDialogs();

      // Closed since last time — hand focus back to whatever opened it, but only
      // if the dialog took focus with it (it usually did: its fields went away).
      const gone = stack.filter((s) => !open.includes(s.el));
      if (gone.length) {
        stack = stack.filter((s) => open.includes(s.el));
        const last = gone[gone.length - 1];
        const active = document.activeElement;
        // "Lost" also covers focus still sitting on a control inside the dialog
        // that just closed: a drawer that only goes visibility:hidden keeps its
        // controls in the document, and the browser drops focus a frame later.
        const lost =
          !active ||
          active === document.body ||
          !document.contains(active) ||
          gone.some((g) => g.el.contains(active));
        const back = last?.opener;
        if (last && !ownsItsKeyboard(last.el) && lost && back && document.contains(back)) back.focus();
      }

      // Newly opened — remember the opener and move focus in.
      for (const el of open) {
        if (stack.some((s) => s.el === el)) continue;
        const active = document.activeElement as HTMLElement | null;
        const outside =
          active && active !== document.body && !active.closest('[role="dialog"]') ? active : lastOutside;
        stack.push({ el, opener: outside && document.contains(outside) ? outside : null });
        // A tick later, so React's own `autoFocus` lands first and is not undone.
        let tries = 0;
        const focusIn = () => {
          if (ownsItsKeyboard(el) || !document.contains(el)) return;
          if (!stack.some((s) => s.el === el)) return; // closed again already
          if (el.contains(document.activeElement)) return;
          const first = focusable(el)[0];
          if (first) {
            first.focus();
          } else {
            el.tabIndex = -1;
            el.focus();
          }
          // A dialog that slides or fades in is not focusable on its very first
          // frame — `visibility` is still `hidden` while the transition sits at
          // progress zero, and focusing a hidden element silently does nothing.
          // Keep trying across the animation rather than giving up on frame one.
          if (!el.contains(document.activeElement) && ++tries < 14) setTimeout(focusIn, 25);
        };
        setTimeout(focusIn, 0);
      }
    };

    // React mutates the DOM constantly; coalesce to one pass per frame.
    const schedule = () => {
      if (queued) return;
      queued = requestAnimationFrame(() => {
        queued = 0;
        sync();
      });
    };

    const observer = new MutationObserver(schedule);
    // `role` as well as childList: most dialogs are mounted and unmounted, but
    // the navigation drawer is always in the DOM and merely becomes a dialog
    // while it is open. Watching only children would never notice it.
    observer.observe(document.body, {
      childList: true,
      subtree: true,
      attributes: true,
      attributeFilter: ["role"],
    });
    sync();

    const onKeyDown = (e: KeyboardEvent) => {
      const top = stack[stack.length - 1];
      if (!top || !document.contains(top.el)) return;

      if (e.key === "Escape") {
        // Give the dialog's own Escape handling, if it has any, the first word;
        // only step in when it turns out there wasn't any.
        const el = top.el;
        setTimeout(() => {
          // Still a dialog, still on screen => nothing handled Escape, so press
          // its own way out. If it is gone (unmounted, or no longer carrying the
          // dialog role) it dealt with Escape itself and must not be poked again.
          if (document.contains(el) && openDialogs().includes(el)) pressClose(el);
        }, 80);
        return;
      }

      if (e.key !== "Tab") return;
      const items = focusable(top.el);
      if (items.length === 0) {
        // Nothing to move to — better to stay put than to land behind the overlay.
        e.preventDefault();
        return;
      }
      const first = items[0]!;
      const last = items[items.length - 1]!;
      const active = document.activeElement as HTMLElement | null;
      if (!active || !top.el.contains(active)) {
        e.preventDefault();
        (e.shiftKey ? last : first).focus();
      } else if (e.shiftKey && active === first) {
        e.preventDefault();
        last.focus();
      } else if (!e.shiftKey && active === last) {
        e.preventDefault();
        first.focus();
      }
    };

    document.addEventListener("keydown", onKeyDown, true);
    return () => {
      document.removeEventListener("keydown", onKeyDown, true);
      document.removeEventListener("focusin", onFocusIn, true);
      observer.disconnect();
      if (queued) cancelAnimationFrame(queued);
    };
  }, []);

  return null;
}
