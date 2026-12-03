"use client";

import { useEffect, useState } from "react";
import type { Section } from "./index";

/**
 * A dismissible notice over the page.
 *
 * A pop-up is an interruption, so the restraint is the feature:
 *  - it waits `delay_seconds` rather than hitting on paint;
 *  - dismissing it is remembered for the session, so it does not reappear on
 *    every page a parent visits;
 *  - the remembered key includes the section id, so editing the notice makes it
 *    show again to someone who dismissed the old one.
 *
 * It renders nothing in the page flow, so its position in the section order does
 * not matter — but it stays a section so it is added, edited and removed the
 * same way as everything else.
 */
export function Popup({ sec }: { sec: Section }) {
  const heading = String(sec.content.heading ?? "");
  const body = String(sec.content.body ?? "");
  const label = String(sec.content.button_label ?? "");
  const href = String(sec.content.button_href ?? "#");
  const delay = Number(sec.content.delay_seconds ?? 2);
  const [open, setOpen] = useState(false);
  const storeKey = `skolar.popup.${sec.id}.${heading}`;

  useEffect(() => {
    if (!heading && !body) return;
    try {
      if (sessionStorage.getItem(storeKey)) return;
    } catch {
      // Private-mode storage throws; showing the pop-up is the safe fallback.
    }
    const t = setTimeout(() => setOpen(true), Math.max(0, delay) * 1000);
    return () => clearTimeout(t);
  }, [delay, heading, body, storeKey]);

  function close() {
    setOpen(false);
    try {
      sessionStorage.setItem(storeKey, "1");
    } catch {
      /* nothing to do — it will show again next page, which is not harmful */
    }
  }

  if (!open) return null;

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={heading}
      onClick={close}
      style={{
        position: "fixed",
        inset: 0,
        zIndex: 2147480000,
        display: "grid",
        placeItems: "center",
        padding: 20,
        background: "rgba(8,10,18,.55)",
      }}
    >
      <div
        onClick={(e) => e.stopPropagation()}
        style={{
          maxWidth: 420,
          width: "100%",
          background: "#fff",
          borderRadius: 16,
          padding: "28px 26px",
          boxShadow: "0 24px 60px rgba(0,0,0,.3)",
          position: "relative",
        }}
      >
        <button
          onClick={close}
          aria-label="Close"
          style={{
            position: "absolute",
            top: 10,
            right: 12,
            border: 0,
            background: "transparent",
            fontSize: 22,
            lineHeight: 1,
            cursor: "pointer",
            color: "#94a3b8",
          }}
        >
          ×
        </button>
        <h3 style={{ fontSize: 20, fontWeight: 700, color: "rgb(var(--site-ink))" }}>{heading}</h3>
        {body && <p style={{ marginTop: 10, color: "rgb(var(--site-ink)/.75)" }}>{body}</p>}
        {label && (
          <a
            href={href}
            style={{
              display: "inline-block",
              marginTop: 20,
              padding: "11px 20px",
              borderRadius: 10,
              background: "rgb(var(--site-accent))",
              color: "#fff",
              fontWeight: 600,
              fontSize: 14,
            }}
          >
            {label}
          </a>
        )}
      </div>
    </div>
  );
}
