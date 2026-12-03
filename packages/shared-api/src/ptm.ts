/** Joining a parent-teacher meeting: where the link comes from. */

/**
 * The room a PTM falls back to when no link was entered.
 *
 * Keyed on the meeting id, not the section: a PTM is a 1:1 about one child, so
 * unlike a class it must NOT share a room with anything else — two families in
 * one room would each hear the other's meeting.
 *
 * Jitsi is used for the same reason Online Class uses it: it needs no account,
 * no credential and no booking call, so the URL genuinely opens a working room
 * the moment it is clicked. A fabricated Zoom number would be a link that
 * always fails, which is worse than no link at all.
 */
export function builtInPtmRoom(row: { id: string }): string {
  return `https://meet.jit.si/${encodeURIComponent(`skolar-ptm-${row.id}`)}`;
}

/**
 * The URL to hand out for one meeting — the teacher's own link if they entered
 * one, otherwise the built-in room. Everyone invited resolves the same value,
 * so teacher, parent and student all land in the same place.
 *
 * Returns null for a meeting that is not online: an in-person or phone meeting
 * has nothing to join, and offering a video link for one would be a lie.
 */
export function ptmMeetingLink(row: { id: string; mode?: string | null; meeting_url?: string | null }): string | null {
  if ((row.mode ?? "in_person") !== "online") return null;
  return row.meeting_url?.trim() || builtInPtmRoom(row);
}

/** True when the link is the fallback rather than one the teacher supplied. */
export function isBuiltInPtmRoom(row: { meeting_url?: string | null }): boolean {
  return !row.meeting_url?.trim();
}
