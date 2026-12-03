"use client";

/**
 * The live classroom: a meeting built around the teaching board.
 *
 * The board is the main view; the teacher's camera sits beside it with the
 * class's cameras below. A screen share takes the main view while it runs (the
 * teacher can switch back to the board). People and chat are one tab each.
 *
 * What someone can do follows their role, which the server sealed into their
 * LiveKit token: the teacher runs the room (screen share, mute, remove, lock
 * mics, hand the pen, record, end the class); students use camera, microphone,
 * chat and raise hand; parents watch and listen.
 *
 * Load client-only (next/dynamic with ssr: false).
 */

import {
  LiveKitRoom,
  RoomAudioRenderer,
  StartAudio,
  useIsRecording,
  useIsSpeaking,
  useLocalParticipant,
  useLocalParticipantPermissions,
  useParticipants,
  useRoomContext,
  useTracks,
  VideoTrack,
  type TrackReferenceOrPlaceholder,
} from "@livekit/components-react";
import {
  api,
  type ClassAttendee,
  type ClassJoin,
  fmtClassDate,
  fmtClassTime,
  type OnlineClassRow,
} from "@skolar/api";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { DisconnectReason, type Participant, RoomEvent, Track } from "livekit-client";
import {
  ArrowLeft,
  Circle,
  Hand,
  Loader2,
  Lock,
  LogOut,
  MessageSquare,
  Mic,
  MicOff,
  MonitorUp,
  PenLine,
  PenOff,
  PhoneOff,
  Send,
  Square,
  Unlock,
  UserMinus,
  Users,
  Video,
  VideoOff,
  X,
} from "lucide-react";
import { type MutableRefObject, type ReactNode, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Board, type BoardHandle } from "./board/Board";
import { picturesToPdf } from "./board/pdf";
import { asBoard, type BoardMessage, type BoardState } from "./board/types";
import { type BoardRoomChannel, boardChannel, type ChannelOf, isHostIdentity, roleOf, roomChannel } from "./channel";

export type ClassroomProps = {
  classId: string;
  /** Leave the classroom screen (back to the list). */
  onLeave: () => void;
  /** Teacher extras in the board's toolbar — AI tools, opening notes. */
  boardTools?: (board: MutableRefObject<BoardHandle | null>, cls: OnlineClassRow) => ReactNode;
};

type ChatLine = { id: string; from: string; name: string; text: string; at: number; mine?: boolean };
type ChatMsg = { t: "chat"; text: string };

const btn =
  "inline-flex h-11 items-center justify-center gap-2 rounded-full px-4 text-sm font-semibold transition disabled:cursor-not-allowed disabled:opacity-40";
const idle = "bg-white/10 text-white hover:bg-white/20";
const off = "bg-rose-600 text-white hover:bg-rose-700";

function initials(name: string) {
  return (
    name
      .replace(/\(.*\)/, "")
      .split(/\s+/)
      .filter(Boolean)
      .slice(0, 2)
      .map((w) => w[0]!.toUpperCase())
      .join("") || "?"
  );
}

function fmtMinutes(s: number) {
  if (s < 60) return s ? "under a minute" : "—";
  const m = Math.round(s / 60);
  return m < 60 ? `${m} min` : `${Math.floor(m / 60)} h ${m % 60} min`;
}

// ---- The room --------------------------------------------------------------------

export function Classroom({ classId, onLeave, boardTools }: ClassroomProps) {
  const qc = useQueryClient();
  const placeQ = useQuery({
    queryKey: ["class-place", classId],
    queryFn: () => api.classPlace(classId),
    // Until the class is live a student waits here; this is how Join appears.
    refetchInterval: (q) => (q.state.data?.class.status === "scheduled" ? 8000 : false),
  });
  const [stage, setStage] = useState<"lobby" | "live" | "ended" | "left" | "removed">("lobby");
  const [join, setJoin] = useState<ClassJoin | null>(null);
  const [board, setBoard] = useState<BoardState | null>(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [mic, setMic] = useState(false);
  const [cam, setCam] = useState(false);

  const place = placeQ.data;
  const cls = place?.class;
  const role = place?.role;
  const host = role === "teacher" || role === "admin";

  useEffect(() => {
    if (host) {
      setMic(true);
      setCam(true);
    }
  }, [host]);

  const enter = async () => {
    if (!cls) return;
    setBusy(true);
    setErr(null);
    try {
      if (host && cls.status === "scheduled") {
        await api.startClass(classId);
      }
      const [j, b] = await Promise.all([
        api.joinClass(classId),
        api.classBoard(classId).catch(() => null),
      ]);
      setBoard(asBoard(b));
      setJoin(j);
      setStage("live");
      qc.invalidateQueries({ queryKey: ["class-place", classId] });
    } catch (e) {
      setErr(e instanceof Error ? e.message : "Could not join the class.");
    } finally {
      setBusy(false);
    }
  };

  if (placeQ.isLoading) {
    return (
      <div className="grid min-h-[60vh] place-items-center">
        <Loader2 className="h-7 w-7 animate-spin text-brand-600" />
      </div>
    );
  }
  if (placeQ.isError || !cls || !role) {
    return (
      <Centered>
        <h1 className="text-lg font-bold text-ink-900">This class isn&apos;t available to you</h1>
        <p className="mt-2 text-sm text-slate-500">{(placeQ.error as Error | null)?.message ?? "It may have been removed."}</p>
        <BackButton onClick={onLeave} />
      </Centered>
    );
  }

  if (stage === "live" && join) {
    return (
      <LiveKitRoom
        serverUrl={join.url}
        token={join.token}
        connect
        audio={mic && join.role !== "parent"}
        video={cam && join.role !== "parent"}
        onDisconnected={(reason) => {
          setJoin(null);
          if (reason === DisconnectReason.ROOM_DELETED) setStage("ended");
          else if (reason === DisconnectReason.PARTICIPANT_REMOVED) setStage("removed");
          else setStage("left");
          qc.invalidateQueries({ queryKey: ["class-place", classId] });
        }}
        onError={(e) => setErr(e.message)}
        className="fixed inset-0 z-50 flex flex-col bg-slate-900"
        data-lk-theme="none"
      >
        <RoomView
          cls={cls}
          join={join}
          initialBoard={board}
          boardTools={boardTools}
          onEnded={() => setStage("ended")}
        />
        <RoomAudioRenderer />
      </LiveKitRoom>
    );
  }

  const when = `${fmtClassDate(cls.class_date)} · ${fmtClassTime(cls.start_time)} – ${fmtClassTime(cls.end_time)}`;
  const status = cls.status ?? "scheduled";
  return (
    <Centered>
      <p className="text-xs font-semibold uppercase tracking-wide text-brand-600">
        {[cls.subject_name, [cls.class_name, cls.section_name].filter(Boolean).join(" ")].filter(Boolean).join(" · ")}
      </p>
      <h1 className="mt-1 text-2xl font-bold text-ink-900">{cls.title}</h1>
      <p className="mt-1 text-sm text-slate-500">
        {when}
        {cls.teacher_name ? ` · ${cls.teacher_name}` : ""}
      </p>

      {stage === "ended" || status === "ended" ? (
        <EndedPanel cls={cls} note={stage === "ended" ? "The class has ended." : null} />
      ) : stage === "removed" ? (
        <p className="mt-6 rounded-xl bg-amber-50 p-4 text-sm text-amber-800">Your teacher removed you from this class.</p>
      ) : status === "cancelled" ? (
        <p className="mt-6 rounded-xl bg-slate-100 p-4 text-sm text-slate-600">This class was cancelled.</p>
      ) : cls.platform !== "classroom" ? (
        <p className="mt-6 rounded-xl bg-slate-100 p-4 text-sm text-slate-600">This class runs on an outside link, not the live classroom.</p>
      ) : !place.live_configured ? (
        <p className="mt-6 rounded-xl bg-amber-50 p-4 text-sm text-amber-800">The live classroom is not set up on this server yet.</p>
      ) : status === "scheduled" && !host ? (
        <div className="mt-6 rounded-xl bg-sky-50 p-4 text-sm text-sky-800">
          The class hasn&apos;t started yet. This page opens the class as soon as your teacher starts it.
        </div>
      ) : (
        <>
          {role !== "parent" && (
            <div className="mt-6 flex justify-center gap-3">
              <button type="button" onClick={() => setMic((v) => !v)} className={`inline-flex h-11 items-center gap-2 rounded-full px-4 text-sm font-semibold ${mic ? "bg-slate-100 text-ink-900" : "bg-rose-50 text-rose-700"}`}>
                {mic ? <Mic className="h-4 w-4" /> : <MicOff className="h-4 w-4" />} {mic ? "Mic on" : "Mic off"}
              </button>
              <button type="button" onClick={() => setCam((v) => !v)} className={`inline-flex h-11 items-center gap-2 rounded-full px-4 text-sm font-semibold ${cam ? "bg-slate-100 text-ink-900" : "bg-rose-50 text-rose-700"}`}>
                {cam ? <Video className="h-4 w-4" /> : <VideoOff className="h-4 w-4" />} {cam ? "Camera on" : "Camera off"}
              </button>
            </div>
          )}
          {role === "parent" && (
            <p className="mt-6 text-sm text-slate-500">Parents join to watch and listen alongside their child.</p>
          )}
          <button
            type="button"
            onClick={enter}
            disabled={busy}
            className="mt-6 inline-flex h-12 items-center gap-2 rounded-xl bg-gradient-to-r from-accent-400 to-accent-500 px-6 text-sm font-semibold text-white shadow-sm transition hover:brightness-95 disabled:opacity-60"
          >
            {busy && <Loader2 className="h-4 w-4 animate-spin" />}
            {host && status === "scheduled" ? "Start the class" : stage === "left" ? "Rejoin the class" : "Join the class"}
          </button>
          {host && status === "scheduled" && (
            <p className="mt-2 text-xs text-slate-500">Starting tells the class it is live, in the app and on WhatsApp.</p>
          )}
        </>
      )}
      {err && <p className="mt-4 rounded-lg bg-rose-50 p-3 text-sm text-rose-700">{err}</p>}
      <BackButton onClick={onLeave} />
    </Centered>
  );
}

function Centered({ children }: { children: ReactNode }) {
  return <div className="mx-auto max-w-xl px-4 py-12 text-center">{children}</div>;
}

function BackButton({ onClick }: { onClick: () => void }) {
  return (
    <button type="button" onClick={onClick} className="mt-8 inline-flex items-center gap-1.5 text-sm font-semibold text-slate-500 hover:text-ink-900">
      <ArrowLeft className="h-4 w-4" /> Back to classes
    </button>
  );
}

function EndedPanel({ cls, note }: { cls: OnlineClassRow; note: string | null }) {
  const [url, setUrl] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const ready = cls.recording_status === "ready";
  return (
    <div className="mt-6 space-y-3">
      {note && <p className="rounded-xl bg-slate-100 p-4 text-sm text-slate-600">{note}</p>}
      {ready ? (
        url ? (
          <video src={url} controls autoPlay className="w-full rounded-xl bg-black" />
        ) : (
          <button
            type="button"
            onClick={() => api.classRecordingLink(cls.id).then((r) => setUrl(r.url)).catch((e: Error) => setErr(e.message))}
            className="inline-flex h-11 items-center gap-2 rounded-xl bg-brand-600 px-5 text-sm font-semibold text-white hover:bg-brand-700"
          >
            <Video className="h-4 w-4" /> Watch the recording
          </button>
        )
      ) : cls.recording_status === "processing" || cls.recording_status === "recording" ? (
        <p className="text-sm text-slate-500">The recording is being prepared. Check back in a few minutes.</p>
      ) : null}
      {err && <p className="text-sm text-rose-700">{err}</p>}
    </div>
  );
}

// ---- Inside the room --------------------------------------------------------------

function RoomView({
  cls,
  join,
  initialBoard,
  boardTools,
  onEnded,
}: {
  cls: OnlineClassRow;
  join: ClassJoin;
  initialBoard: BoardState | null;
  boardTools?: ClassroomProps["boardTools"];
  onEnded: () => void;
}) {
  const room = useRoomContext();
  const host = join.role === "teacher" || join.role === "admin";
  const me = join.identity;
  const participants = useParticipants();
  const { localParticipant, isMicrophoneEnabled, isCameraEnabled, isScreenShareEnabled } = useLocalParticipant();
  const perms = useLocalParticipantPermissions();
  const recording = useIsRecording();
  const [, bump] = useState(0);
  const [pen, setPen] = useState<string | null>(null);
  const penRef = useRef<string | null>(null);
  penRef.current = pen;
  const [tab, setTab] = useState<"people" | "chat">("people");
  const [panelOpen, setPanelOpen] = useState(true);
  const [view, setView] = useState<"board" | "screen">("board");
  const [chat, setChat] = useState<ChatLine[]>([]);
  const [unread, setUnread] = useState(0);
  const [locked, setLocked] = useState(false);
  const [confirmEnd, setConfirmEnd] = useState(false);
  const [toast, setToast] = useState<string | null>(null);
  const boardRef = useRef<BoardHandle | null>(null);

  const say = (m: string) => {
    setToast(m);
    setTimeout(() => setToast((t) => (t === m ? null : t)), 4000);
  };

  // Hands and names live in participant attributes; redraw when they change.
  useEffect(() => {
    const re = () => bump((n) => n + 1);
    room.on(RoomEvent.ParticipantAttributesChanged, re);
    return () => {
      room.off(RoomEvent.ParticipantAttributesChanged, re);
    };
  }, [room]);

  // Opened in an effect, not a memo: an effect's clean-up closes it, and a
  // remount (React runs effects twice in development) must get a fresh one
  // rather than keep the closed one.
  const [channel, setChannel] = useState<BoardRoomChannel | null>(null);
  useEffect(() => {
    const c = boardChannel(room, () => penRef.current);
    setChannel(c);
    return () => c.close();
  }, [room]);

  // The pen: the teacher decides, everyone follows.
  useEffect(() => {
    if (!channel) return;
    return channel.subscribe((msg: BoardMessage, from: string) => {
      if (msg.t === "pen" && isHostIdentity(from)) setPen(msg.to);
    });
  }, [channel]);
  // A joiner learns who holds the pen; a pen holder who leaves gives it back.
  useEffect(() => {
    if (!host || !channel) return;
    const joined = (p: Participant) => {
      channel.send({ t: "pen", to: penRef.current }, { to: [p.identity] });
      // The board as it stands, once their side is listening.
      setTimeout(() => {
        const s = boardRef.current?.getState();
        if (s) channel.send({ t: "snap", s }, { to: [p.identity], big: true });
      }, 1500);
    };
    const left = (p: Participant) => {
      if (p.identity === penRef.current) {
        setPen(null);
        channel.send({ t: "pen", to: null });
      }
    };
    room.on(RoomEvent.ParticipantConnected, joined);
    room.on(RoomEvent.ParticipantDisconnected, left);
    return () => {
      room.off(RoomEvent.ParticipantConnected, joined);
      room.off(RoomEvent.ParticipantDisconnected, left);
    };
  }, [room, channel, host]);

  // While recording, the recorder (which joins unseen) is kept up to date with
  // the whole board now and then, on top of every stroke.
  useEffect(() => {
    if (!host || !recording || !channel) return;
    const snap = () => {
      const s = boardRef.current?.getState();
      if (s) channel.send({ t: "snap", s }, { big: true });
    };
    const first = setTimeout(snap, 4000);
    const every = setInterval(snap, 60_000);
    return () => {
      clearTimeout(first);
      clearInterval(every);
    };
  }, [host, recording, channel]);

  // Chat.
  const [chatChannel, setChatChannel] = useState<ChannelOf<ChatMsg> | null>(null);
  useEffect(() => {
    const c = roomChannel<ChatMsg>(room, "chat");
    setChatChannel(c);
    return () => c.close();
  }, [room]);
  useEffect(() => {
    if (!chatChannel) return;
    return chatChannel.subscribe((msg, from) => {
      const who = room.getParticipantByIdentity(from);
      setChat((c) => [...c, { id: `${from}${Date.now()}${Math.random()}`, from, name: who?.name || "Someone", text: String(msg.text).slice(0, 1000), at: Date.now() }].slice(-200));
      setUnread((n) => n + 1);
    });
  }, [chatChannel, room]);
  useEffect(() => {
    if (tab === "chat" && panelOpen) setUnread(0);
  }, [tab, panelOpen, chat.length]);

  const screens = useTracks([Track.Source.ScreenShare], { onlySubscribed: false });
  const screen = screens[0];
  const hadScreen = useRef(false);
  useEffect(() => {
    // A new screen share takes the main view; when it stops, the board returns.
    if (screen && !hadScreen.current) setView("screen");
    if (!screen && hadScreen.current) setView("board");
    hadScreen.current = !!screen;
  }, [screen]);

  const cams = useTracks([{ source: Track.Source.Camera, withPlaceholder: true }], { onlySubscribed: false }).filter(
    (t) => roleOf(t.participant.identity) !== "recorder",
  );
  const hostCams = cams.filter((t) => isHostIdentity(t.participant.identity));
  const others = cams.filter((t) => !isHostIdentity(t.participant.identity));

  const canEdit = host || pen === me;
  const canPublish = perms?.canPublish ?? join.role !== "parent";
  const hand = localParticipant.attributes?.hand === "1";
  const hands = participants.filter((p) => p.attributes?.hand === "1");

  const moderate = async (body: Parameters<typeof api.moderateClass>[1], done: string) => {
    try {
      await api.moderateClass(cls.id, body);
      say(done);
    } catch (e) {
      say(e instanceof Error ? e.message : "That didn't work.");
    }
  };

  const givePen = (identity: string | null) => {
    setPen(identity);
    channel?.send({ t: "pen", to: identity });
  };

  const toggleRecording = async () => {
    try {
      await api.classRecording(cls.id, recording ? "stop" : "start");
      say(recording ? "Recording stopped. It will be ready shortly after the class." : "Recording started.");
    } catch (e) {
      say(e instanceof Error ? e.message : "The recorder didn't start.");
    }
  };

  const saveBoard = useCallback(
    (s: BoardState) => {
      if (host) api.saveClassBoard(cls.id, s).catch(() => {});
    },
    [host, cls.id],
  );

  const sendChat = (text: string) => {
    const t = text.trim();
    if (!t) return;
    if (!chatChannel) return;
    chatChannel.send({ t: "chat", text: t });
    setChat((c) => [...c, { id: `me${Date.now()}`, from: me, name: "You", text: t, at: Date.now(), mine: true }]);
  };

  return (
    <div className="flex min-h-0 flex-1 flex-col text-white">
      {/* Top bar */}
      <div className="flex h-14 shrink-0 items-center gap-3 border-b border-white/10 px-3 sm:px-4">
        <div className="min-w-0 flex-1">
          <p className="truncate text-sm font-semibold">{cls.title}</p>
          <p className="truncate text-xs text-white/60">
            {[cls.subject_name, [cls.class_name, cls.section_name].filter(Boolean).join(" ")].filter(Boolean).join(" · ")}
            {cls.teacher_name ? ` · ${cls.teacher_name}` : ""}
          </p>
        </div>
        {recording && (
          <span className="inline-flex items-center gap-1.5 rounded-full bg-rose-600/90 px-2.5 py-1 text-xs font-semibold">
            <Circle className="h-2.5 w-2.5 fill-current" /> Recording
          </span>
        )}
        {pen === me && !host && (
          <span className="inline-flex items-center gap-1.5 rounded-full bg-emerald-600/90 px-2.5 py-1 text-xs font-semibold">
            <PenLine className="h-3.5 w-3.5" /> You have the pen
          </span>
        )}
        <span className="hidden items-center gap-1 text-xs text-white/70 sm:inline-flex">
          <Users className="h-3.5 w-3.5" /> {participants.filter((p) => roleOf(p.identity) !== "recorder").length}
        </span>
      </div>

      {/* Main + side */}
      <div className="flex min-h-0 flex-1 flex-col lg:flex-row">
        <div className="relative min-h-[45vh] flex-1 lg:min-h-0">
          {screen && (
            <div className="absolute right-3 top-3 z-20 flex overflow-hidden rounded-lg bg-slate-900/80 text-xs font-semibold shadow">
              <button type="button" onClick={() => setView("board")} className={`px-3 py-1.5 ${view === "board" ? "bg-white text-ink-900" : "text-white"}`}>Board</button>
              <button type="button" onClick={() => setView("screen")} className={`px-3 py-1.5 ${view === "screen" ? "bg-white text-ink-900" : "text-white"}`}>Screen</button>
            </div>
          )}
          <div className={`absolute inset-0 ${view === "screen" && screen ? "invisible" : ""}`}>
            <Board
              initial={initialBoard}
              canEdit={canEdit}
              isHost={host}
              channel={channel}
              onChange={host ? saveBoard : undefined}
              apiRef={boardRef}
              toolbar={host && boardTools ? boardTools(boardRef, cls) : undefined}
              className="text-ink-900"
            />
          </div>
          {view === "screen" && screen && (
            <div className="absolute inset-0 grid place-items-center bg-black">
              <VideoTrack trackRef={screen} className="h-full w-full object-contain" />
            </div>
          )}
        </div>

        {panelOpen && (
          <aside className="flex max-h-[45vh] w-full shrink-0 flex-col border-t border-white/10 bg-slate-950/60 lg:max-h-none lg:w-80 lg:border-l lg:border-t-0">
            <div className="grid shrink-0 grid-cols-2 gap-2 p-2">
              {hostCams.slice(0, 1).map((t) => (
                <div key={t.participant.identity} className="col-span-2">
                  <Tile trackRef={t} big />
                </div>
              ))}
              {others.slice(0, 6).map((t) => (
                <Tile key={t.participant.identity} trackRef={t} />
              ))}
            </div>
            <div className="flex shrink-0 border-y border-white/10 text-sm font-semibold">
              <button type="button" onClick={() => setTab("people")} className={`flex-1 py-2 ${tab === "people" ? "text-white" : "text-white/50"}`}>
                People{hands.length ? ` · ${hands.length} hand${hands.length > 1 ? "s" : ""}` : ""}
              </button>
              <button type="button" onClick={() => setTab("chat")} className={`flex-1 py-2 ${tab === "chat" ? "text-white" : "text-white/50"}`}>
                Chat{unread && tab !== "chat" ? ` · ${unread}` : ""}
              </button>
            </div>
            <div className="min-h-0 flex-1 overflow-y-auto">
              {tab === "people" ? (
                <People
                  participants={participants}
                  me={me}
                  host={host}
                  pen={pen}
                  cls={cls}
                  onPen={givePen}
                  onMute={(p) => {
                    const sid = p.getTrackPublication(Track.Source.Microphone)?.trackSid;
                    if (sid) moderate({ action: "mute", identity: p.identity, track_sid: sid }, `${p.name} is muted.`);
                  }}
                  onRemove={(p) => moderate({ action: "remove", identity: p.identity }, `${p.name} was removed.`)}
                />
              ) : (
                <Chat lines={chat} canSend={join.role !== "parent"} onSend={sendChat} />
              )}
            </div>
          </aside>
        )}
      </div>

      {/* Controls */}
      <div className="flex shrink-0 flex-wrap items-center justify-center gap-2 border-t border-white/10 px-3 py-3">
        {join.role !== "parent" && (
          <>
            <button
              type="button"
              disabled={!canPublish}
              title={canPublish ? undefined : "Your teacher has turned off students' microphones and cameras."}
              onClick={() => localParticipant.setMicrophoneEnabled(!isMicrophoneEnabled).catch((e) => say(e.message))}
              className={`${btn} ${isMicrophoneEnabled ? idle : off}`}
            >
              {isMicrophoneEnabled ? <Mic className="h-4 w-4" /> : <MicOff className="h-4 w-4" />}
              <span className="hidden sm:inline">{isMicrophoneEnabled ? "Mute" : "Unmute"}</span>
            </button>
            <button
              type="button"
              disabled={!canPublish}
              onClick={() => localParticipant.setCameraEnabled(!isCameraEnabled).catch((e) => say(e.message))}
              className={`${btn} ${isCameraEnabled ? idle : off}`}
            >
              {isCameraEnabled ? <Video className="h-4 w-4" /> : <VideoOff className="h-4 w-4" />}
              <span className="hidden sm:inline">{isCameraEnabled ? "Stop video" : "Start video"}</span>
            </button>
          </>
        )}
        {host && (
          <button
            type="button"
            onClick={() => localParticipant.setScreenShareEnabled(!isScreenShareEnabled, { audio: true }).catch((e) => say(e.message))}
            className={`${btn} ${isScreenShareEnabled ? "bg-emerald-600 text-white hover:bg-emerald-700" : idle}`}
          >
            <MonitorUp className="h-4 w-4" />
            <span className="hidden sm:inline">{isScreenShareEnabled ? "Stop sharing" : "Share screen"}</span>
          </button>
        )}
        {join.role === "student" && (
          <button
            type="button"
            onClick={() => localParticipant.setAttributes({ hand: hand ? "" : "1" }).catch(() => {})}
            className={`${btn} ${hand ? "bg-amber-500 text-ink-900 hover:bg-amber-400" : idle}`}
          >
            <Hand className="h-4 w-4" />
            <span className="hidden sm:inline">{hand ? "Lower hand" : "Raise hand"}</span>
          </button>
        )}
        {host && (
          <button
            type="button"
            onClick={() => {
              const next = !locked;
              setLocked(next);
              moderate({ action: next ? "lock" : "unlock" }, next ? "Students' microphones and cameras are off." : "Students can use their microphones and cameras.");
            }}
            className={`${btn} ${locked ? "bg-amber-500 text-ink-900 hover:bg-amber-400" : idle}`}
            title="Turn students' microphones and cameras off, or allow them again"
          >
            {locked ? <Unlock className="h-4 w-4" /> : <Lock className="h-4 w-4" />}
            <span className="hidden sm:inline">{locked ? "Allow mics" : "Lock mics"}</span>
          </button>
        )}
        {host && join.can_record && (
          <button type="button" onClick={toggleRecording} className={`${btn} ${recording ? "bg-rose-600 text-white hover:bg-rose-700" : idle}`}>
            {recording ? <Square className="h-4 w-4" /> : <Circle className="h-4 w-4" />}
            <span className="hidden sm:inline">{recording ? "Stop recording" : "Record"}</span>
          </button>
        )}
        <button type="button" onClick={() => setPanelOpen((v) => !v)} className={`${btn} ${idle} relative`}>
          {tab === "chat" ? <MessageSquare className="h-4 w-4" /> : <Users className="h-4 w-4" />}
          <span className="hidden sm:inline">{panelOpen ? "Hide panel" : "People & chat"}</span>
          {!panelOpen && unread > 0 && <span className="absolute -right-1 -top-1 grid h-5 min-w-5 place-items-center rounded-full bg-accent-500 px-1 text-[10px]">{unread}</span>}
        </button>
        {host ? (
          <>
            <button type="button" onClick={() => room.disconnect()} className={`${btn} ${idle}`} title="Leave; the class stays open">
              <LogOut className="h-4 w-4" /> <span className="hidden sm:inline">Leave</span>
            </button>
            <button type="button" onClick={() => setConfirmEnd(true)} className={`${btn} bg-rose-600 text-white hover:bg-rose-700`}>
              <PhoneOff className="h-4 w-4" /> End class
            </button>
          </>
        ) : (
          <button type="button" onClick={() => room.disconnect()} className={`${btn} bg-rose-600 text-white hover:bg-rose-700`}>
            <PhoneOff className="h-4 w-4" /> Leave
          </button>
        )}
      </div>

      <StartAudio label="Click to turn on the class's sound" className="fixed bottom-24 left-1/2 z-50 -translate-x-1/2 rounded-full bg-accent-500 px-4 py-2 text-sm font-semibold text-white shadow-lg" />
      {toast && (
        <div className="fixed bottom-24 left-1/2 z-50 -translate-x-1/2 rounded-xl bg-white px-4 py-2 text-sm font-medium text-ink-900 shadow-lg">{toast}</div>
      )}
      {confirmEnd && (
        <EndDialog
          cls={cls}
          board={boardRef}
          onClose={() => setConfirmEnd(false)}
          onEnded={() => {
            room.disconnect();
            onEnded();
          }}
        />
      )}
    </div>
  );
}

function Tile({ trackRef, big }: { trackRef: TrackReferenceOrPlaceholder; big?: boolean }) {
  const p = trackRef.participant;
  const speaking = useIsSpeaking(p);
  const on = !!trackRef.publication && !trackRef.publication.isMuted && trackRef.publication.isSubscribed !== false;
  const hand = p.attributes?.hand === "1";
  return (
    <div className={`relative overflow-hidden rounded-xl bg-slate-800 ${big ? "aspect-video" : "aspect-[4/3]"} ${speaking ? "ring-2 ring-emerald-400" : ""}`}>
      {on && trackRef.publication ? (
        <VideoTrack trackRef={trackRef as any} className="h-full w-full object-cover" />
      ) : (
        <div className="grid h-full w-full place-items-center">
          <span className={`grid place-items-center rounded-full bg-slate-600 font-semibold ${big ? "h-14 w-14 text-lg" : "h-9 w-9 text-xs"}`}>{initials(p.name || p.identity)}</span>
        </div>
      )}
      <span className="absolute bottom-1 left-1 max-w-[90%] truncate rounded bg-black/60 px-1.5 py-0.5 text-[11px]">
        {p.name || "Guest"}
        {!p.isMicrophoneEnabled && " (muted)"}
      </span>
      {hand && <Hand className="absolute right-1 top-1 h-4 w-4 text-amber-400" />}
    </div>
  );
}

function People({
  participants,
  me,
  host,
  pen,
  cls,
  onPen,
  onMute,
  onRemove,
}: {
  participants: Participant[];
  me: string;
  host: boolean;
  pen: string | null;
  cls: OnlineClassRow;
  onPen: (identity: string | null) => void;
  onMute: (p: Participant) => void;
  onRemove: (p: Participant) => void;
}) {
  const [attendance, setAttendance] = useState<ClassAttendee[] | null>(null);
  const [loading, setLoading] = useState(false);
  const order = (p: Participant) => {
    const r = roleOf(p.identity);
    return (r === "teacher" || r === "admin" ? 0 : r === "student" ? 2 : 3) - (p.attributes?.hand === "1" ? 1 : 0);
  };
  const list = participants.filter((p) => roleOf(p.identity) !== "recorder").sort((a, b) => order(a) - order(b));

  if (attendance) {
    const present = attendance.filter((a) => a.role === "student" && a.present).length;
    const total = attendance.filter((a) => a.role === "student").length;
    return (
      <div className="p-3 text-sm">
        <div className="mb-2 flex items-center justify-between">
          <p className="font-semibold">Attendance · {present} of {total}</p>
          <button type="button" onClick={() => setAttendance(null)} className="rounded p-1 text-white/60 hover:bg-white/10" aria-label="Close attendance"><X className="h-4 w-4" /></button>
        </div>
        <ul className="space-y-1">
          {attendance.map((a) => (
            <li key={`${a.role}${a.student_id ?? a.user_id}`} className="flex items-center justify-between gap-2 rounded-lg px-2 py-1.5 hover:bg-white/5">
              <span className="min-w-0 truncate">
                {a.roll_no ? <span className="mr-1 text-white/40">{a.roll_no}</span> : null}
                {a.name}
                {a.role !== "student" && <span className="ml-1 text-xs text-white/40">({a.role})</span>}
              </span>
              <span className={`shrink-0 text-xs ${a.present ? "text-emerald-300" : "text-rose-300"}`}>
                {a.present ? (a.in_room ? "Here" : fmtMinutes(a.seconds)) : "Absent"}
              </span>
            </li>
          ))}
        </ul>
      </div>
    );
  }

  return (
    <div className="p-2 text-sm">
      {host && (
        <button
          type="button"
          onClick={() => {
            setLoading(true);
            api.classAttendance(cls.id).then(setAttendance).catch(() => {}).finally(() => setLoading(false));
          }}
          className="mb-2 inline-flex w-full items-center justify-center gap-1.5 rounded-lg bg-white/10 py-2 text-xs font-semibold hover:bg-white/15"
        >
          {loading ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Users className="h-3.5 w-3.5" />} Attendance
        </button>
      )}
      <ul className="space-y-0.5">
        {list.map((p) => {
          const r = roleOf(p.identity);
          const isMe = p.identity === me;
          const student = r === "student";
          return (
            <li key={p.identity} className="group flex items-center gap-2 rounded-lg px-2 py-1.5 hover:bg-white/5">
              <span className="grid h-7 w-7 shrink-0 place-items-center rounded-full bg-slate-700 text-[11px] font-semibold">{initials(p.name || "?")}</span>
              <span className="min-w-0 flex-1 truncate">
                {p.name || "Guest"}
                {isMe && <span className="text-white/40"> (you)</span>}
                <span className="block text-[11px] text-white/40">
                  {r === "teacher" ? "Teacher" : r === "admin" ? "School" : r === "parent" ? "Parent" : "Student"}
                  {p.identity === pen ? " · has the pen" : ""}
                </span>
              </span>
              {p.attributes?.hand === "1" && <Hand className="h-4 w-4 shrink-0 text-amber-400" />}
              {p.isMicrophoneEnabled ? <Mic className="h-4 w-4 shrink-0 text-white/60" /> : <MicOff className="h-4 w-4 shrink-0 text-white/30" />}
              {host && student && (
                <span className="flex shrink-0 gap-0.5">
                  <IconBtn title={p.identity === pen ? "Take the pen back" : "Give the pen"} onClick={() => onPen(p.identity === pen ? null : p.identity)}>
                    {p.identity === pen ? <PenOff className="h-3.5 w-3.5" /> : <PenLine className="h-3.5 w-3.5" />}
                  </IconBtn>
                  {p.isMicrophoneEnabled && (
                    <IconBtn title="Mute" onClick={() => onMute(p)}>
                      <MicOff className="h-3.5 w-3.5" />
                    </IconBtn>
                  )}
                  <IconBtn title="Remove from the class" onClick={() => onRemove(p)}>
                    <UserMinus className="h-3.5 w-3.5" />
                  </IconBtn>
                </span>
              )}
              {host && r === "parent" && (
                <IconBtn title="Remove from the class" onClick={() => onRemove(p)}>
                  <UserMinus className="h-3.5 w-3.5" />
                </IconBtn>
              )}
            </li>
          );
        })}
      </ul>
    </div>
  );
}

function IconBtn({ title, onClick, children }: { title: string; onClick: () => void; children: ReactNode }) {
  return (
    <button type="button" title={title} aria-label={title} onClick={onClick} className="grid h-7 w-7 place-items-center rounded-md text-white/70 hover:bg-white/10 hover:text-white">
      {children}
    </button>
  );
}

function Chat({ lines, canSend, onSend }: { lines: ChatLine[]; canSend: boolean; onSend: (t: string) => void }) {
  const [text, setText] = useState("");
  const end = useRef<HTMLDivElement | null>(null);
  // Braces matter: newer browsers return a Promise from scrollIntoView, and an
  // effect that returns anything but a clean-up function breaks React.
  useEffect(() => {
    end.current?.scrollIntoView({ block: "end" });
  }, [lines.length]);
  return (
    <div className="flex h-full min-h-[12rem] flex-col">
      <div className="min-h-0 flex-1 space-y-2 overflow-y-auto p-3 text-sm">
        {lines.length === 0 && <p className="text-center text-xs text-white/40">Messages in this class appear here.</p>}
        {lines.map((l) => (
          <div key={l.id} className={l.mine ? "text-right" : ""}>
            <p className="text-[11px] text-white/40">{l.name}</p>
            <p className={`inline-block max-w-[90%] whitespace-pre-wrap break-words rounded-xl px-3 py-1.5 text-left ${l.mine ? "bg-brand-600" : "bg-white/10"}`}>{l.text}</p>
          </div>
        ))}
        <div ref={end} />
      </div>
      {canSend ? (
        <form
          onSubmit={(e) => {
            e.preventDefault();
            onSend(text);
            setText("");
          }}
          className="flex shrink-0 gap-2 border-t border-white/10 p-2"
        >
          <input value={text} onChange={(e) => setText(e.target.value)} maxLength={1000} placeholder="Message the class" className="h-9 min-w-0 flex-1 rounded-lg bg-white/10 px-3 text-sm text-white placeholder:text-white/40 focus:outline-none focus:ring-2 focus:ring-brand-400" />
          <button type="submit" disabled={!text.trim()} className="grid h-9 w-9 place-items-center rounded-lg bg-brand-600 disabled:opacity-40" aria-label="Send">
            <Send className="h-4 w-4" />
          </button>
        </form>
      ) : (
        <p className="shrink-0 border-t border-white/10 p-3 text-center text-xs text-white/40">Parents can read the chat.</p>
      )}
    </div>
  );
}

function EndDialog({
  cls,
  board,
  onClose,
  onEnded,
}: {
  cls: OnlineClassRow;
  board: MutableRefObject<BoardHandle | null>;
  onClose: () => void;
  onEnded: () => void;
}) {
  const [save, setSave] = useState(true);
  const [share, setShare] = useState(true);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  const end = async () => {
    setBusy(true);
    setErr(null);
    try {
      let materialId: string | null = null;
      if (save && cls.section_id) {
        const pngs = (await board.current?.allPagesPng()) ?? [];
        if (pngs.length) {
          const pdf = await picturesToPdf(pngs);
          const b64 = await new Promise<string>((res, rej) => {
            const r = new FileReader();
            r.onerror = () => rej(new Error("Could not read the board."));
            r.onload = () => res(String(r.result).split(",")[1] ?? "");
            r.readAsDataURL(pdf);
          });
          const title = `${cls.title} — board, ${fmtClassDate(cls.class_date)}`;
          const m = await api.createCourseMaterial({
            section_id: cls.section_id,
            subject_id: cls.subject_id,
            title: title.slice(0, 200),
            description: "The board from the live class.",
            category: "note",
            visible_to_students: share,
            file_name: `${title.replace(/[\\/:*?"<>|]/g, "-").slice(0, 120)}.pdf`,
            file_type: "application/pdf",
            file_size: pdf.size,
            file_data: b64,
          });
          materialId = m.id;
        }
      }
      await api.endClass(cls.id, { board_material_id: materialId });
      onEnded();
    } catch (e) {
      setErr(e instanceof Error ? e.message : "Couldn't end the class.");
      setBusy(false);
    }
  };

  return (
    <div className="fixed inset-0 z-[60] grid place-items-center bg-black/60 p-4" onClick={busy ? undefined : onClose}>
      <div className="w-full max-w-md rounded-2xl bg-white p-5 text-ink-900 shadow-xl" onClick={(e) => e.stopPropagation()}>
        <h2 className="text-lg font-bold">End the class for everyone?</h2>
        <p className="mt-1 text-sm text-slate-500">Everyone leaves the room{cls.record ? " and the recording stops" : ""}.</p>
        {cls.section_id && (
          <div className="mt-4 space-y-2 text-sm">
            <label className="flex items-start gap-2">
              <input type="checkbox" checked={save} onChange={(e) => setSave(e.target.checked)} className="mt-0.5" />
              <span>Save the board to My Notes as a PDF</span>
            </label>
            {save && (
              <label className="ml-6 flex items-start gap-2">
                <input type="checkbox" checked={share} onChange={(e) => setShare(e.target.checked)} className="mt-0.5" />
                <span>Share it with the class (Study Material)</span>
              </label>
            )}
          </div>
        )}
        {err && <p className="mt-3 rounded-lg bg-rose-50 p-2 text-sm text-rose-700">{err}</p>}
        <div className="mt-5 flex justify-end gap-2">
          <button type="button" onClick={onClose} disabled={busy} className="h-10 rounded-lg px-4 text-sm font-semibold text-slate-600 hover:bg-slate-100">Keep teaching</button>
          <button type="button" onClick={end} disabled={busy} className="inline-flex h-10 items-center gap-2 rounded-lg bg-rose-600 px-4 text-sm font-semibold text-white hover:bg-rose-700 disabled:opacity-60">
            {busy && <Loader2 className="h-4 w-4 animate-spin" />} End class
          </button>
        </div>
      </div>
    </div>
  );
}

