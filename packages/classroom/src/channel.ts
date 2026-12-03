/**
 * The board and the chat, carried over the LiveKit room itself.
 *
 * Small messages (a stroke, a page turn) go as data packets; anything large (the
 * whole board for a late joiner, a picture) goes as a text stream, which LiveKit
 * splits and reassembles. A packet over ~14 KB is sent as a stream too, since
 * the reliable channel will not carry more.
 *
 * Every message arrives with the sender's identity as LiveKit knows it — set by
 * the server from the signed token, not by the sender — so ``accept`` can trust
 * it when deciding whose strokes count (the teacher's, and the pen holder's).
 */

import { type Participant, type Room, RoomEvent } from "livekit-client";
import type { BoardChannel, BoardMessage } from "./board/types";

const enc = new TextEncoder();
const dec = new TextDecoder();
const MAX_PACKET = 14_000;

export type ChannelOf<M> = {
  send(msg: M, opts?: { to?: string[]; big?: boolean }): void;
  subscribe(handler: (msg: M, from: string) => void): () => void;
  close(): void;
};

export function roomChannel<M extends { t?: string }>(
  room: Room,
  topic: string,
  accept: (msg: M, from: string) => boolean = () => true,
): ChannelOf<M> {
  const handlers = new Set<(msg: M, from: string) => void>();
  const deliver = (raw: string, from: string) => {
    let msg: M;
    try {
      msg = JSON.parse(raw);
    } catch {
      return;
    }
    if (!accept(msg, from)) return;
    handlers.forEach((h) => h(msg, from));
  };
  const onData = (payload: Uint8Array, participant?: Participant, _kind?: unknown, t?: string) => {
    if (t !== topic || !participant) return;
    deliver(dec.decode(payload), participant.identity);
  };
  room.on(RoomEvent.DataReceived, onData);
  try {
    room.registerTextStreamHandler(topic, async (reader, info) => {
      deliver(await reader.readAll(), info.identity);
    });
  } catch {
    // Already registered by an earlier mount of the same room; close() of that
    // one will have run, so this only happens in React's double-mount in dev.
  }
  return {
    send(msg, opts) {
      // Not before the room is up (or after it closed): LiveKit logs an error
      // for each attempt, and the teacher re-sends the board to every joiner.
      if (room.state !== "connected") return;
      const lp = room.localParticipant;
      if (lp.permissions && !lp.permissions.canPublishData) return;
      const text = JSON.stringify(msg);
      const bytes = enc.encode(text);
      const to = opts?.to;
      if (opts?.big || bytes.length > MAX_PACKET) {
        lp.sendText(text, { topic, destinationIdentities: to }).catch(() => {});
      } else {
        lp.publishData(bytes, {
          // The laser pointer is sent many times a second; a lost one is
          // replaced by the next, so it does not need delivery guarantees.
          reliable: msg.t !== "ptr",
          topic,
          destinationIdentities: to,
        }).catch(() => {});
      }
    },
    subscribe(h) {
      handlers.add(h);
      return () => {
        handlers.delete(h);
      };
    },
    close() {
      room.off(RoomEvent.DataReceived, onData);
      try {
        room.unregisterTextStreamHandler(topic);
      } catch {
        /* never registered */
      }
    },
  };
}

export type BoardRoomChannel = BoardChannel & { close(): void };

/** The role in a participant's identity ("teacher_<user id>"), set by the server. */
export function roleOf(identity: string): "teacher" | "admin" | "student" | "parent" | "recorder" | null {
  const r = identity.split("_", 1)[0];
  return r === "teacher" || r === "admin" || r === "student" || r === "parent" || r === "recorder" ? r : null;
}

export const isHostIdentity = (identity: string) => {
  const r = roleOf(identity);
  return r === "teacher" || r === "admin";
};

/** The board channel: the teacher's word is final, and the pen holder may draw. */
export function boardChannel(room: Room, penHolder: () => string | null): BoardRoomChannel {
  return roomChannel<BoardMessage>(room, "board", (msg, from) => {
    if (isHostIdentity(from)) return true;
    if (msg.t === "sync?") return true;
    const pen = penHolder();
    return !!pen && from === pen && (msg.t === "els" || msg.t === "files" || msg.t === "ptr");
  });
}
