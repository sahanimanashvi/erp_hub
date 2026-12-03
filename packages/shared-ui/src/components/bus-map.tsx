/// <reference path="../leaflet-css.d.ts" />
"use client";

import { useEffect, useRef } from "react";
import type * as L from "leaflet";
import { cn } from "../lib/cn";
import type { BusStatus } from "./bus-track";

/**
 * A live map of a school bus (or a whole fleet) and its route's stops.
 *
 * Leaflet over OpenStreetMap tiles, which need no key. NEXT_PUBLIC_MAP_TILE_URL
 * swaps the tile server (a paid one, or a school's own) without a code change.
 * The positions come from the tracking API, which is fed by Traccar.
 *
 * Renders nothing when there is nothing to place — no bus position and no stop
 * with coordinates — so the stop line and the coordinates around it stay the
 * whole story for a bus with no tracker, exactly as before.
 *
 * Leaflet touches `window` when it loads, so it and its stylesheet are
 * imported inside the effect: on the client only, and only on a page that
 * shows a map — the other pages of the portal never load either. The view fits everything the first time and whenever a
 * bus or stop is added or removed, but not on every 30-second position update:
 * somebody who has zoomed in to a street keeps that view.
 */

export type MapBus = { id: string; label: string; lat: number; lng: number; status: BusStatus; heading?: number | null };
export type MapStop = { name?: string; time?: string | null; lat?: number | null; lng?: number | null };

const TILE_URL = process.env.NEXT_PUBLIC_MAP_TILE_URL || "https://tile.openstreetmap.org/{z}/{x}/{y}.png";
const ATTRIBUTION = '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors';

const BUS_COLOUR: Record<BusStatus, string> = {
  moving: "#059669",
  idle: "#D97706",
  offline: "#E11D48",
  no_signal: "#94A3B8",
};

const esc = (s: string) => s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

const busIcon = (Lf: typeof L, b: MapBus) =>
  Lf.divIcon({
    className: "",
    iconSize: [34, 34],
    iconAnchor: [17, 17],
    html: `<div style="width:34px;height:34px;border-radius:9999px;background:${BUS_COLOUR[b.status] ?? BUS_COLOUR.no_signal};border:3px solid #fff;box-shadow:0 2px 8px rgba(15,23,42,.35);display:grid;place-items:center">
      <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="#fff" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><path d="M8 6v6"/><path d="M15 6v6"/><path d="M2 12h19.6"/><path d="M18 18h3s.5-1.7.8-2.8c.1-.4.2-.8.2-1.2 0-.4-.1-.8-.2-1.2l-1.4-5C20.1 6.8 19.1 6 18 6H4a2 2 0 0 0-2 2v10h3"/><circle cx="7" cy="18" r="2"/><path d="M9 18h5"/><circle cx="16" cy="18" r="2"/></svg>
    </div>`,
  });

const stopIcon = (Lf: typeof L, mine: boolean) =>
  Lf.divIcon({
    className: "",
    iconSize: mine ? [18, 18] : [12, 12],
    iconAnchor: mine ? [9, 9] : [6, 6],
    html: `<div style="width:100%;height:100%;border-radius:9999px;background:${mine ? "#F26522" : "#0A55EB"};border:2px solid #fff;box-shadow:0 1px 4px rgba(15,23,42,.35)"></div>`,
  });

export function BusMap({
  buses,
  stops = [],
  mineIndex,
  onPick,
  center,
  className,
}: {
  buses: MapBus[];
  stops?: MapStop[];
  /** The viewer's own stop, drawn larger and in orange. */
  mineIndex?: number | null;
  /** Clicking the map reports the point — used to place a stop. */
  onPick?: (lat: number, lng: number) => void;
  /** Where to open when there is nothing on the map yet. */
  center?: [number, number] | null;
  className?: string;
}) {
  const box = useRef<HTMLDivElement>(null);
  const map = useRef<L.Map | null>(null);
  const layer = useRef<L.LayerGroup | null>(null);
  const lib = useRef<typeof L | null>(null);
  const fitted = useRef("");
  const pick = useRef(onPick);
  pick.current = onPick;

  const placed = stops
    .map((s, i) => ({ ...s, i }))
    .filter((s) => s.lat != null && s.lng != null) as Array<MapStop & { i: number; lat: number; lng: number }>;
  const empty = buses.length === 0 && placed.length === 0 && !onPick;

  // Create the map once.
  useEffect(() => {
    if (empty || !box.current || map.current) return;
    let gone = false;
    Promise.all([import("leaflet"), import("leaflet/dist/leaflet.css")]).then(([mod]) => {
      const Lf = (mod.default ?? mod) as typeof L;
      if (gone || !box.current) return;
      lib.current = Lf;
      const m = Lf.map(box.current, { scrollWheelZoom: false, attributionControl: true }).setView([20.59, 78.96], 5);
      Lf.tileLayer(TILE_URL, { maxZoom: 19, attribution: ATTRIBUTION }).addTo(m);
      m.on("click", (e: L.LeafletMouseEvent) => pick.current?.(e.latlng.lat, e.latlng.lng));
      layer.current = Lf.layerGroup().addTo(m);
      map.current = m;
      fitted.current = "\u0000"; // not a real key: the first draw always fits
      draw();
    });
    return () => {
      gone = true;
      map.current?.remove();
      map.current = null;
      layer.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [empty]);

  // Redraw on every update.
  const draw = () => {
    const Lf = lib.current;
    const m = map.current;
    const g = layer.current;
    if (!Lf || !m || !g) return;
    g.clearLayers();
    if (placed.length > 1) {
      Lf.polyline(placed.map((s) => [s.lat, s.lng] as [number, number]), {
        color: "#0A55EB", weight: 3, opacity: 0.45, dashArray: "6 8",
      }).addTo(g);
    }
    for (const s of placed) {
      const mine = mineIndex != null && s.i === mineIndex;
      Lf.marker([s.lat, s.lng], { icon: stopIcon(Lf, mine), zIndexOffset: mine ? 500 : 0 })
        .bindTooltip(`${esc(s.name ?? "Stop")}${s.time ? ` · ${esc(s.time)}` : ""}${mine ? " · your stop" : ""}`)
        .addTo(g);
    }
    for (const b of buses) {
      Lf.marker([b.lat, b.lng], { icon: busIcon(Lf, b), zIndexOffset: 1000 })
        .bindTooltip(esc(b.label))
        .addTo(g);
    }
    const key = [...buses.map((b) => b.id), ...placed.map((s) => `${s.i}`)].join("|");
    if (key !== fitted.current) {
      fitted.current = key;
      const pts = [...buses.map((b) => [b.lat, b.lng]), ...placed.map((s) => [s.lat, s.lng])] as [number, number][];
      if (pts.length === 1) m.setView(pts[0]!, 15);
      else if (pts.length > 1) m.fitBounds(Lf.latLngBounds(pts), { padding: [36, 36], maxZoom: 16 });
      // Nothing to place yet: start where the caller suggests (the school's
      // other stops, say) rather than at the whole of India.
      else if (center) m.setView(center, 13);
    }
  };
  useEffect(draw);

  if (empty) return null;
  return (
    <div
      ref={box}
      className={cn("relative z-0 h-72 w-full overflow-hidden rounded-2xl ring-1 ring-slate-200", onPick && "cursor-crosshair", className)}
    />
  );
}
