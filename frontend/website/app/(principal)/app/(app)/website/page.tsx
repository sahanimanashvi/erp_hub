"use client";

import Link from "@principal/link";
import {
  ArrowRight, Eye, ExternalLink, FileText, Globe, LayoutTemplate, Megaphone, Pencil, Rocket,
  Sparkles, Undo2,
} from "lucide-react";
import { api } from "@skolar/api";
import { Toast, useToast } from "@principal/components/actions";
import { Badge, Button, Card, ErrorState, PageHeader, Spinner } from "@principal/components/ui";
import {
  previewUrl,
  usePreviewToken,
  useSiteMutation,
  useSitePages,
  useSiteSettings,
  useSiteUrl,
} from "@principal/lib/site";

/**
 * Website overview — the module's landing screen.
 *
 * Answers the three questions a principal actually arrives with: is my site
 * live, what is its address, and what do I still need to do. The building and
 * the editing both live one click away.
 */
export default function WebsitePage() {
  const [toast, notify] = useToast();
  const settings = useSiteSettings();
  const pages = useSitePages();
  const preview = usePreviewToken();
  const url = useSiteUrl();

  const publish = useSiteMutation(() => api.publishSite());
  const unpublish = useSiteMutation(() => api.unpublishSite());

  if (settings.isLoading || pages.isLoading) return <Spinner />;
  if (settings.error) return <ErrorState message={(settings.error as Error).message} />;

  const s = settings.data!;
  const list = pages.data ?? [];
  const live = s.status === "published";
  const hasHome = list.some((p) => p.is_home);
  // "Empty" in the sense that matters: a site nobody has written anything on
  // yet. That is the moment the form is worth interrupting them about; after it
  // the offer becomes just another card in the grid.
  // A live site is not "no website", whatever its pages hold (Principal BUG-148).
  const empty = !live && !list.some((p) => p.written || p.section_count > 0);

  // Flash news, shown here with the site's state and publish (BUG-156).
  const flash = (Array.isArray((s.content as Record<string, unknown>)?.flash_news) ? (s.content as { flash_news: Array<{ text?: string; enabled?: boolean }> }).flash_news : [])
    .filter((i) => i && i.text);
  const flashShown = flash.filter((i) => i.enabled !== false).map((i) => String(i.text));

  // "Dirty" is per-row on the backend, so the site is dirty if the settings or
  // ANY page has drifted from what the public is being served.
  const dirty = s.has_unpublished_changes || list.some((p) => p.has_unpublished_changes);

  async function doPublish() {
    try {
      await publish.mutateAsync(undefined as never);
      notify("Website published ✓");
    } catch (e) {
      notify((e as Error).message);
    }
  }
  async function doUnpublish() {
    try {
      await unpublish.mutateAsync(undefined as never);
      notify("Website taken offline");
    } catch (e) {
      notify((e as Error).message);
    }
  }

  return (
    <div className="w-full space-y-6">
      <PageHeader
        title="Publish"
        subtitle="Your school's public website — answer the questions, look it over, publish. This is where it is published."
      />

      {empty && (
        <Link href="/website/edit" className="block">
          <Card className="flex flex-col gap-4 border-brand-200 bg-gradient-to-br from-brand-50 to-white transition hover:border-brand-300 hover:shadow-md sm:flex-row sm:items-center sm:justify-between">
            <div className="min-w-0">
              <div className="flex items-center gap-2">
                <Sparkles className="h-5 w-5 text-brand-600" />
                <p className="font-semibold text-slate-900">
                  You don&apos;t have a website yet. Let&apos;s build one.
                </p>
              </div>
              <p className="mt-1.5 max-w-2xl text-sm text-slate-600">
                Tell the assistant about your school and it writes the whole site —
                page by page, in your own words. Already have a website? Give it
                the address and it rebuilds that instead. Nothing goes live until
                you publish it.
              </p>
            </div>
            <span className="inline-flex h-11 shrink-0 items-center gap-2 rounded-xl bg-brand-600 px-5 text-sm font-semibold text-white">
              Start <ArrowRight className="h-4 w-4" />
            </span>
          </Card>
        </Link>
      )}

      <Card className="flex flex-col gap-5 sm:flex-row sm:items-center sm:justify-between">
        <div className="min-w-0">
          <div className="flex items-center gap-2.5">
            <Globe className="h-5 w-5 text-brand-600" />
            <Badge tone={live ? "green" : "slate"}>{live ? "Live" : "Not published"}</Badge>
            {live && dirty && <Badge tone="amber">Unpublished changes</Badge>}
          </div>
          <p className="mt-3 text-sm text-slate-500">Your website address</p>
          {live ? (
            <a
              href={url}
              target="_blank"
              rel="noreferrer"
              className="mt-1 inline-flex items-center gap-1.5 break-all text-lg font-semibold text-brand-600 hover:underline"
            >
              {url}
              <ExternalLink className="h-4 w-4 shrink-0" />
            </a>
          ) : (
            <p className="mt-1 break-all text-lg font-semibold text-slate-400">{url}</p>
          )}
          <p className="mt-2 text-xs text-slate-400">
            This address is set from your school&apos;s registered name and cannot be
            changed — it&apos;s what parents will have bookmarked and shared.
          </p>
        </div>

        <div className="shrink-0">
          <div className="flex flex-wrap items-center gap-2.5">
            {/* Preview comes before Publish deliberately: it is the step that
                makes publishing safe, and a principal who has never seen their
                draft is the one most likely to publish something wrong. */}
            <a
              href={previewUrl(preview.data?.token)}
              target="_blank"
              rel="noreferrer"
              aria-disabled={!preview.data?.token}
              className={`inline-flex h-11 items-center justify-center gap-2 rounded-xl border border-slate-200 bg-white px-5 text-sm font-semibold text-slate-700 transition hover:bg-slate-50 ${
                preview.data?.token ? "" : "pointer-events-none opacity-60"
              }`}
            >
              <Eye className="h-4 w-4" />
              Preview
            </a>
            {/* The one Publish button (Principal BUG-155): Edit Website and
                Flash News send the principal here. */}
            <Button onClick={doPublish} disabled={publish.isPending || !hasHome || (live && !dirty)}>
              <Rocket className="h-4 w-4" />
              {live ? (dirty ? "Publish changes" : "Up to date") : "Publish website"}
            </Button>
            {/* Beside Publish, on the card it acts on (BUG-150). */}
            {live && (
              <Button variant="secondary" onClick={doUnpublish} disabled={unpublish.isPending}>
                <Undo2 className="h-4 w-4" />
                Take offline
              </Button>
            )}
          </div>
          {!hasHome && (
            <p className="mt-2 max-w-[18rem] text-xs text-amber-600">
              Add a home page first — visitors landing on your address would
              otherwise get nothing.
            </p>
          )}
          <p className="mt-2 max-w-[18rem] text-xs text-slate-400">
            Preview shows your draft, including changes you haven&apos;t published.
          </p>
        </div>
      </Card>

      <Card className="overflow-hidden p-0">
        <div className="flex flex-wrap items-center gap-3 border-b border-slate-100 px-5 py-3">
          <Megaphone className="h-4 w-4 text-brand-600" />
          <h2 className="font-semibold text-slate-900">Flash news</h2>
          <span className="text-sm text-slate-500">{flash.length} item{flash.length === 1 ? "" : "s"}, {flashShown.length} shown</span>
          <Link href="/website/flash-news" className="ml-auto text-sm font-semibold text-brand-700 hover:underline">Manage flash news</Link>
        </div>
        <div className="flex items-center gap-3 bg-accent-500 px-5 py-3 text-sm font-semibold text-white">
          <span className="shrink-0 rounded bg-black/20 px-2 py-0.5 text-[11px] uppercase tracking-widest">Latest</span>
          <span className="truncate">{flashShown.join("  ·  ") || "Nothing to show yet"}</span>
        </div>
      </Card>

      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3 2xl:grid-cols-6">
        <Link href="/website/edit">
          <Card className="h-full transition hover:border-brand-200 hover:shadow-md">
            <Pencil className="h-5 w-5 text-brand-600" />
            <p className="mt-3 font-semibold text-slate-900">Edit your website</p>
            <p className="mt-1 text-sm text-slate-500">
              Ask for a change and watch it appear
            </p>
          </Card>
        </Link>
        <Link href="/website/pages">
          <Card className="h-full transition hover:border-brand-200 hover:shadow-md">
            <FileText className="h-5 w-5 text-brand-600" />
            <p className="mt-3 font-semibold text-slate-900">Pages</p>
            <p className="mt-1 text-sm text-slate-500">
              {list.length} page{list.length === 1 ? "" : "s"}
              {hasHome ? "" : " — no home page yet"}
            </p>
          </Card>
        </Link>
        {/* Every part of the website has its shortcut (BUG-151). */}
        <Link href="/website/templates">
          <Card className="h-full transition hover:border-brand-200 hover:shadow-md">
            <LayoutTemplate className="h-5 w-5 text-brand-600" />
            <p className="mt-3 font-semibold text-slate-900">Template</p>
            <p className="mt-1 text-sm text-slate-500">The design your pages are drawn in</p>
          </Card>
        </Link>
        <Link href="/website/settings">
          <Card className="h-full transition hover:border-brand-200 hover:shadow-md">
            <Globe className="h-5 w-5 text-brand-600" />
            <p className="mt-3 font-semibold text-slate-900">Site settings</p>
            <p className="mt-1 text-sm text-slate-500">Logo, colours, contact details</p>
          </Card>
        </Link>
        <Link href="/website/flash-news">
          <Card className="h-full transition hover:border-brand-200 hover:shadow-md">
            <Megaphone className="h-5 w-5 text-brand-600" />
            <p className="mt-3 font-semibold text-slate-900">Flash news</p>
            <p className="mt-1 text-sm text-slate-500">The scrolling strip of announcements</p>
          </Card>
        </Link>
        <Link href="/website/edit">
          <Card className="h-full transition hover:border-brand-200 hover:shadow-md">
            <Sparkles className="h-5 w-5 text-brand-600" />
            <p className="mt-3 font-semibold text-slate-900">Build it again</p>
            <p className="mt-1 text-sm text-slate-500">
              Ask the assistant to start afresh — or hand over an old site to rebuild
            </p>
          </Card>
        </Link>
      </div>

      <Toast message={toast} />
    </div>
  );
}
