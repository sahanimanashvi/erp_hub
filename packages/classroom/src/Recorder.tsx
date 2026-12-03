"use client";

/**
 * What a recording shows: the board filling the frame, the teacher's camera in
 * the corner, and a screen share in place of the board while one runs.
 *
 * LiveKit's recorder (Egress) opens this page in a headless browser with its
 * own hidden, listen-only token in the URL. It cannot ask for the board, so the
 * teacher's screen sends the whole board shortly after recording starts and
 * every minute after, on top of every stroke as it happens.
 *
 * Egress starts recording when the page logs START_RECORDING and stops when it
 * logs END_RECORDING (or the recording is stopped from the server).
 */

import { LiveKitRoom, RoomAudioRenderer, useRoomContext, useTracks, VideoTrack } from "@livekit/components-react";
import { RoomEvent, Track } from "livekit-client";
import { useEffect, useRef, useState } from "react";
import { Board } from "./board/Board";
import type { BoardMessage } from "./board/types";
import { type BoardRoomChannel, boardChannel, isHostIdentity } from "./channel";

export function Recorder({ url, token }: { url: string; token: string }) {
  return (
    <LiveKitRoom serverUrl={url} token={token} connect audio={false} video={false} className="fixed inset-0 bg-white" data-lk-theme="none">
      <RecorderView />
      <RoomAudioRenderer />
    </LiveKitRoom>
  );
}

function RecorderView() {
  const room = useRoomContext();
  const [pen, setPen] = useState<string | null>(null);
  const penRef = useRef<string | null>(null);
  penRef.current = pen;
  const [channel, setChannel] = useState<BoardRoomChannel | null>(null);
  useEffect(() => {
    const c = boardChannel(room, () => penRef.current);
    setChannel(c);
    return () => c.close();
  }, [room]);
  useEffect(() => {
    if (!channel) return;
    return channel.subscribe((msg: BoardMessage, from: string) => {
      if (msg.t === "pen" && isHostIdentity(from)) setPen(msg.to);
    });
  }, [channel]);

  useEffect(() => {
    let started = false;
    const start = () => {
      if (started) return;
      started = true;
      // A moment for the first snapshot of the board to arrive.
      setTimeout(() => console.log("START_RECORDING"), 1500);
    };
    if (room.state === "connected") start();
    const end = () => console.log("END_RECORDING");
    room.on(RoomEvent.Connected, start);
    room.on(RoomEvent.Disconnected, end);
    return () => {
      room.off(RoomEvent.Connected, start);
      room.off(RoomEvent.Disconnected, end);
    };
  }, [room]);

  const screen = useTracks([Track.Source.ScreenShare])[0];
  const teacherCam = useTracks([Track.Source.Camera]).find((t) => isHostIdentity(t.participant.identity));

  return (
    <div className="skolar-recorder relative h-full w-full">
      {/* The recording shows the board, not the board's menus and zoom buttons. */}
      <style>{".skolar-recorder .excalidraw .layer-ui__wrapper{display:none!important}"}</style>
      <div className={`absolute inset-0 ${screen ? "invisible" : ""}`}>
        <Board canEdit={false} isHost={false} channel={channel} chrome={false} />
      </div>
      {screen && (
        <div className="absolute inset-0 grid place-items-center bg-black">
          <VideoTrack trackRef={screen} className="h-full w-full object-contain" />
        </div>
      )}
      {teacherCam && (
        <div className="absolute bottom-4 right-4 z-10 aspect-video w-[22%] overflow-hidden rounded-xl bg-slate-800 shadow-lg ring-2 ring-white">
          <VideoTrack trackRef={teacherCam} className="h-full w-full object-cover" />
        </div>
      )}
    </div>
  );
}
