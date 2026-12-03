"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "@skolar/api";
import { useAuth } from "./auth";

/** Query hooks + the public URL helper for the school-website module. */

export const useSiteSettings = () =>
  useQuery({ queryKey: ["site-settings"], queryFn: () => api.siteSettings() });

export const useSiteTemplates = () =>
  useQuery({ queryKey: ["site-templates"], queryFn: () => api.siteTemplates() });

export const useSitePages = () =>
  useQuery({ queryKey: ["site-pages"], queryFn: () => api.sitePages() });

/**
 * Every image this school has uploaded.
 *
 * One list for the whole editor: the picker opens from a dozen places (each
 * image field in the inspector, every photograph on the canvas) and they all
 * show the same library, so it is cached under one key and invalidated by the
 * upload/delete helpers below rather than refetched per opening.
 */
export const useSiteMedia = () =>
  useQuery({ queryKey: ["site-media"], queryFn: () => api.siteMedia(), staleTime: 60 * 1000 });

/**
 * One template's full editing schema — the labels for every site-wide field.
 *
 * The editor's inspector needs to call "profile.name" *School name*, and say it
 * belongs to *School identity*. That mapping is the backend's catalogue, so it
 * is fetched rather than duplicated here: a template that gains a field gains it
 * in the editor with no frontend change.
 */
export const useSiteTemplateDetail = (key: string | undefined) =>
  useQuery({
    queryKey: ["site-template", key],
    queryFn: () => api.siteTemplate(key!),
    enabled: !!key,
    staleTime: 10 * 60 * 1000,
  });

/**
 * Invalidate everything the website module reads.
 *
 * Publishing rewrites every page's status as well as the settings row, and
 * changing the template changes what the page editor should preview — so the
 * mutations here refresh both lists rather than trying to patch caches
 * individually and getting it subtly wrong.
 */
export function useSiteMutation<TArgs, TResult>(fn: (args: TArgs) => Promise<TResult>) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: fn,
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["site-settings"] });
      qc.invalidateQueries({ queryKey: ["site-pages"] });
      qc.invalidateQueries({ queryKey: ["site-page"] });
    },
  });
}

/**
 * The school's public website address.
 *
 * Built from the school's slug, which is fixed at registration and never
 * editable — it is the public URL, so changing it would break every printed
 * link and search result pointing at the school.
 *
 * The base domain comes from NEXT_PUBLIC_SCHOOL_SITE_DOMAIN so staging and
 * production can differ; the fallback matches the production zone.
 */
/**
 * Where the renderer lives, as the *browser* must reach it.
 *
 * Set this once the school sites have a public hostname and previews can go
 * back to being cross-origin, as they were meant to be. Until then it is unset,
 * and previews are proxied same-origin through /site-preview instead — see
 * `previewUrl`. Left exported so the public address has one home when it exists.
 */
export const SITE_ORIGIN = process.env.NEXT_PUBLIC_SCHOOL_SITE_ORIGIN || "";

/**
 * A short-lived preview token, kept alive for as long as the editor is open.
 *
 * Minting is a POST, so it is a mutation rather than a query — but the token is
 * needed the moment the gallery opens, and asking for one per card would mint
 * six. One per mount, shared by every card and the "Preview site" button.
 *
 * It renews itself. `staleTime` alone did not: it only says a cached token may
 * be reused without refetching, so nothing ever went and got a new one while
 * the editor stayed mounted. Past the thirtieth minute the canvas was framing a
 * dead token, and the next reload — a hero edit, a theme change, switching page
 * — rendered "This preview has expired" with no way back but a browser reload.
 * A timer set from the token's own `expires_in` is what actually refreshes it,
 * and it runs in a background tab too, because coming back after lunch is the
 * case that broke.
 */
const PREVIEW_TTL_FALLBACK = 30 * 60 * 1000;

export function usePreviewToken() {
  return useQuery({
    queryKey: ["site-preview-token"],
    queryFn: () => api.sitePreviewToken(),
    // Staleness alone was not enough. Nothing in the editor remounts this query
    // or changes its key, so a stale token was simply never refetched — and
    // building a site takes ten to twenty minutes, which is most of the way to
    // the thirty-minute expiry. A principal who watched a long build got a
    // preview that turned into "this preview link has expired" partway through,
    // with the build still running behind it. An interval is what makes the
    // refresh actually happen; `inBackground` because the editor tab is very
    // often not the focused one while a site is being built.
    //
    // The interval is half the life the SERVER gave this token rather than a
    // number written here, so the two cannot drift apart if the backend ever
    // changes the TTL, and every refresh has a full half-life of slack.
    refetchInterval: (q) => halfLife(q.state.data?.expires_in),
    refetchIntervalInBackground: true,
    staleTime: (q) => halfLife(q.state.data?.expires_in),
    // Coming back to the tab after lunch is the other way a token goes stale.
    refetchOnWindowFocus: true,
  });
}

/** Half of `expires_in` (seconds) in ms, floored at a minute. */
function halfLife(expiresIn: number | undefined): number {
  if (!expiresIn || expiresIn <= 0) return PREVIEW_TTL_FALLBACK / 2;
  return Math.max(60_000, (expiresIn * 1000) / 2);
}

/**
 * The renderer URL for a draft preview. `template` overrides the saved choice.
 *
 * Relative by default, so the browser asks this portal and the /site-preview
 * rewrite forwards to the renderer server-side. An absolute SITE_ORIGIN is only
 * safe once it is a real public HTTPS address: a bare hostname the viewer's
 * machine cannot resolve produces a frame that never loads, and a plain-HTTP one
 * is blocked outright as mixed content on an HTTPS portal. Both fail silently,
 * which is exactly how the gallery came to show six frames of nothing.
 */
export function previewUrl(
  token: string | undefined,
  opts: { template?: string; path?: string; bare?: boolean } = {},
): string {
  if (!token) return "";
  const qs = new URLSearchParams({ preview: token });
  if (opts.template) qs.set("template", opts.template);
  if (opts.bare) qs.set("bare", "1");
  const path = opts.path ? `/${opts.path}` : "/";
  if (SITE_ORIGIN) return `${SITE_ORIGIN}${path}?${qs}`;
  // Told where it is being served from, because the proxy is invisible from
  // inside: a page's own <a href="/about"> would otherwise resolve against this
  // portal and navigate the preview to the Skolar portal instead.
  qs.set("base", "/site-preview");
  return `/site-preview${path}?${qs}`;
}

/**
 * The editor canvas, framed **same-origin** through this portal's own proxy.
 *
 * Not SITE_ORIGIN: a cross-origin frame cannot be driven directly, cannot be
 * measured for the block chrome, and never receives a drag begun over the block
 * library. The /site-canvas rewrite in next.config.mjs puts the renderer on this
 * origin so all three work — see the note there about what that costs.
 */
export function canvasUrl(
  token: string | undefined,
  path: string,
  opts: { template?: string } = {},
): string {
  if (!token) return "";
  const qs = new URLSearchParams({ preview: token, canvas: "1", base: "/site-canvas" });
  if (opts.template) qs.set("template", opts.template);
  return `/site-canvas/${path}?${qs}`;
}

export function useSiteUrl(path = ""): string {
  const { activeSchool } = useAuth();
  const domain =
    process.env.NEXT_PUBLIC_SCHOOL_SITE_DOMAIN || "skolarbot.com";
  const slug = activeSchool?.school_slug ?? "";
  const suffix = path ? `/${path}` : "";
  return `https://${slug}.${domain}${suffix}`;
}
