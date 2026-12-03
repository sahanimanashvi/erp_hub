/**
 * The WhatsApp marketing consent shown on the demo form.
 *
 * Restored after a merge: `components/sections/Contact.tsx` imports this and the
 * file was never committed, so the website could not typecheck or build. The
 * wording and version here are copied verbatim from the server that records
 * them — `backend/comm-service/app/api/routes/leads.py`, which says in as many
 * words that it mirrors this file.
 *
 * The SERVER stamps what was agreed to; this constant only puts the same words
 * on screen. Change the two together and bump the version, so every consent
 * already recorded still points at the words that person actually saw.
 */
export const WHATSAPP_CONSENT = {
  version: "2026-09-13",
  text:
    "Send me SkolarBot updates, offers and event invites on WhatsApp. " +
    "I can reply STOP at any time to stop them.",
} as const;
