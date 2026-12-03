/// <reference path="../leaflet-css.d.ts" />
"use client";

import { useEffect, useRef } from "react";
import type * as L from "leaflet";
import { cn } from "../lib/cn";

/**
 * Where a school's families come from: one circle per area (a pincode or a town), sized by how many students and
 * enquiries it holds, coloured by how many of its enquiries became admissions. The school, when it can be placed,
 * is a marker in the middle.
 *
 * Same map as BusMap: Leaflet over OpenStreetMap tiles (NEXT_PUBLIC_MAP_TILE_URL swaps the server), loaded in the
 * effect so only a page that shows a map pulls Leaflet in.
 */

export type CatchmentArea = {
  key: string;
  label: string;
  place?: string | null;
  lat: number;
  lng: number;
  students: number;
  enquiries: number;
  enrolled: number;
  conversion_rate: number | null;
};

const TILE_URL = process.env.NEXT_PUBLIC_MAP_TILE_URL || "https://tile.openstreetmap.org/{z}/{x}/{y}.png";
const ATTRIBUTION = '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors';
const esc = (s: string) => s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

/** Conversion to a colour: none yet (slate), low (orange), good (green). */
const tone = (a: CatchmentArea) =>
  a.enquiries === 0 ? "#0A55EB" : (a.conversion_rate ?? 0) >= 25 ? "#059669" : (a.conversion_rate ?? 0) > 0 ? "#F26522" : "#94A3B8";

/** Density to a colour: thin (yellow) through orange to dense (red). */
function heatColour(r: number): string {
  const stops: Array<[number, [number, number, number]]> = [[0, [253, 224, 71]], [0.5, [242, 101, 34]], [1, [220, 38, 38]]];
  const [lo, hi] = r <= 0.5 ? [stops[0]!, stops[1]!] : [stops[1]!, stops[2]!];
  const t = (r - lo[0]) / (hi[0] - lo[0]);
  const c = lo[1].map((v, i) => Math.round(v + (hi[1][i]! - v) * t));
  return `rgb(${c.join(",")})`;
}

export function CatchmentMap({
  areas,
  school,
  measure = "both",
  heat = false,
  rings = [],
  className,
}: {
  areas: CatchmentArea[];
  school?: { name?: string | null; lat?: number | null; lng?: number | null } | null;
  /** Distance rings round the school, in km (sheet round 9, BUG-68). Drawn only when the school is on the map. */
  rings?: number[];
  /** What sizes a circle: students, enquiries, or both. */
  measure?: "students" | "enquiries" | "both";
  /** Density heatmap instead of circles: dense areas glow and run together. */
  heat?: boolean;
  className?: string;
}) {
  const box = useRef<HTMLDivElement>(null);
  const map = useRef<L.Map | null>(null);
  const layer = useRef<L.LayerGroup | null>(null);
  const lib = useRef<typeof L | null>(null);
  const fitted = useRef("");

  useEffect(() => {
    if (!box.current || map.current) return;
    let gone = false;
    Promise.all([import("leaflet"), import("leaflet/dist/leaflet.css")]).then(([mod]) => {
      const Lf = (mod.default ?? mod) as typeof L;
      if (gone || !box.current) return;
      lib.current = Lf;
      const m = Lf.map(box.current, { scrollWheelZoom: false, attributionControl: true }).setView([20.59, 78.96], 5);
      // The thin white line across the map (sheet round 9, BUG-66): leaflet.css blends tiles with
      // `mix-blend-mode: plus-lighter`, so where two tiles meet on a half pixel (a laptop at 125%, a fractional
      // zoom) the shared pixel row is added twice and comes out white. Tiles are drawn normally here, each one
      // pixel bigger so neighbours overlap and no gap opens instead (Leaflet issue 3575).
      type Tiles = L.TileLayer & { _initTile: (tile: HTMLElement) => void };
      const base = Lf.TileLayer.prototype as unknown as Tiles;
      const Seamless = Lf.TileLayer.extend({
        _initTile(this: Tiles, tile: HTMLElement) {
          base._initTile.call(this, tile);
          const size = this.getTileSize();
          tile.style.width = `${size.x + 1}px`;
          tile.style.height = `${size.y + 1}px`;
          tile.style.mixBlendMode = "normal";
        },
      }) as unknown as new (url: string, o: L.TileLayerOptions) => L.TileLayer;
      new Seamless(TILE_URL, { maxZoom: 19, attribution: ATTRIBUTION }).addTo(m);
      layer.current = Lf.layerGroup().addTo(m);
      // The heatmap's own layer, blurred so neighbouring areas run together into a density surface.
      const pane = m.createPane("catchment-heat");
      pane.style.filter = "blur(14px)";
      pane.style.zIndex = "420";
      map.current = m;
      fitted.current = "\u0000";
      draw();
    });
    return () => {
      gone = true;
      map.current?.remove();
      map.current = null;
      layer.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const size = (a: CatchmentArea) => (measure === "students" ? a.students : measure === "enquiries" ? a.enquiries : a.students + a.enquiries);

  const draw = () => {
    const Lf = lib.current;
    const m = map.current;
    const g = layer.current;
    if (!Lf || !m || !g) return;
    g.clearLayers();
    const peak = Math.max(1, ...areas.map(size));
    for (const a of [...areas].sort((x, y) => size(y) - size(x))) {
      const n = size(a);
      if (!n) continue;
      if (heat) {
        const r = n / peak;
        Lf.circleMarker([a.lat, a.lng], {
          pane: "catchment-heat", radius: 16 + Math.sqrt(r) * 42, weight: 0, fillColor: heatColour(r), fillOpacity: 0.35 + r * 0.4,
        })
          .bindTooltip(`<strong>${esc(a.label)}</strong><br/>${a.students} student${a.students === 1 ? "" : "s"} · ${a.enquiries} enquir${a.enquiries === 1 ? "y" : "ies"}`)
          .addTo(g);
        continue;
      }
      const colour = tone(a);
      Lf.circleMarker([a.lat, a.lng], {
        radius: 6 + Math.sqrt(n / peak) * 26,
        color: "#fff",
        weight: 2,
        fillColor: colour,
        fillOpacity: 0.7,
      })
        .bindTooltip(
          `<strong>${esc(a.label)}</strong>${a.place ? `<br/>${esc(a.place)}` : ""}<br/>${a.students} student${a.students === 1 ? "" : "s"} · ${a.enquiries} enquir${a.enquiries === 1 ? "y" : "ies"}${a.enquiries ? ` · ${a.enrolled} admitted` : ""}`,
        )
        .addTo(g);
    }
    if (school?.lat != null && school?.lng != null) {
      for (const km of rings) {
        Lf.circle([school.lat, school.lng], { radius: km * 1000, color: "#0A55EB", weight: 1.5, dashArray: "6 6", fill: false, interactive: false }).addTo(g);
        // The ring's distance, on its top edge.
        Lf.marker([school.lat + km / 111.32, school.lng], {
          interactive: false,
          icon: Lf.divIcon({ className: "", iconSize: [44, 18], iconAnchor: [22, 9], html: `<div style="font:600 11px Inter,system-ui,sans-serif;color:#0A55EB;background:rgba(255,255,255,.9);border-radius:6px;text-align:center;line-height:18px">${km} km</div>` }),
        }).addTo(g);
      }
      Lf.marker([school.lat, school.lng], {
        zIndexOffset: 1000,
        icon: Lf.divIcon({
          className: "",
          iconSize: [30, 30],
          iconAnchor: [15, 15],
          html: `<div style="width:30px;height:30px;border-radius:8px;background:#0A55EB;border:3px solid #fff;box-shadow:0 2px 8px rgba(15,23,42,.35);display:grid;place-items:center"><svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="#fff" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><path d="m4 6 8-4 8 4"/><path d="m18 10 4 2v8a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2v-8l4-2"/><path d="M14 22v-4a2 2 0 0 0-4 0v4"/><path d="M18 5v17"/><path d="M6 5v17"/></svg></div>`,
        }),
      })
        .bindTooltip(esc(school.name ?? "School"))
        .addTo(g);
    }
    const key = areas.map((a) => a.key).join("|") + (school?.lat ?? "") + rings.join(",");
    if (key !== fitted.current) {
      fitted.current = key;
      // The widest ring is kept in view as well as the areas.
      const far = school?.lat != null && school?.lng != null && rings.length ? Math.max(...rings) / 111.32 : 0;
      const pts = [
        ...areas.map((a) => [a.lat, a.lng]),
        ...(school?.lat != null && school?.lng != null ? [[school.lat, school.lng], [school.lat + far, school.lng + far / Math.cos((school.lat * Math.PI) / 180)], [school.lat - far, school.lng - far / Math.cos((school.lat * Math.PI) / 180)]] : []),
      ] as [number, number][];
      if (pts.length === 1) m.setView(pts[0]!, 12);
      else if (pts.length > 1) m.fitBounds(Lf.latLngBounds(pts), { padding: [40, 40], maxZoom: 13 });
    }
  };
  useEffect(draw);

  return <div ref={box} className={cn("relative z-0 h-96 w-full overflow-hidden rounded-2xl ring-1 ring-slate-200", className)} />;
}
