"use client";

import { useState } from "react";
import { Check, ExternalLink, Loader2, Maximize2, X } from "lucide-react";
import { api, type SiteTemplate } from "@skolar/api";
import { Toast, useToast } from "@principal/components/actions";
import { Button, Card, ErrorState, PageHeader, Spinner } from "@principal/components/ui";
import { SitePreview } from "@principal/components/SitePreview";
import { DesignTabs } from "@principal/components/DesignTabs";
import {
  previewUrl,
  usePreviewToken,
  useSiteMutation,
  useSiteSettings,
  useSiteTemplates,
} from "@principal/lib/site";

/**
 * Template gallery, with a live preview of the school's OWN content.
 *
 * A colour swatch tells a principal almost nothing about what they are choosing,
 * and a stock screenshot shows someone else's school. Each card instead embeds
 * the real renderer, previewing the school's real content through that template
 * — so "how will this look for us" is answered before anything is saved.
 *
 * The frames render at a desktop width and are scaled down, because a template
 * squeezed into a 380px card would show its mobile layout and every template
 * would look the same.
 */


export default function WebsiteTemplatesPage() {
  const [toast, notify] = useToast();
  const settings = useSiteSettings();
  const templates = useSiteTemplates();
  const preview = usePreviewToken();
  const [expanded, setExpanded] = useState<SiteTemplate | null>(null);

  const choose = useSiteMutation((key: string) => api.updateSiteSettings({ template_key: key }));

  if (settings.isLoading || templates.isLoading) return <Spinner />;
  if (templates.error) return <ErrorState message={(templates.error as Error).message} />;

  const current = settings.data?.template_key;
  const token = preview.data?.token;

  async function pick(key: string, name: string) {
    try {
      await choose.mutateAsync(key);
      setExpanded(null);
      notify(`${name} selected — publish to make it live`);
    } catch (e) {
      notify((e as Error).message);
    }
  }

  return (
    <div className="w-full space-y-6">
      <DesignTabs current="templates" />
      <PageHeader
        title="Choose a template"
        subtitle="Each preview below is your own content. Switching template never changes your content — only how it looks."
      />

      <div className="grid gap-6 lg:grid-cols-2 xl:grid-cols-3">
        {(templates.data ?? []).map((t) => {
          const selected = t.key === current;
          return (
            <Card
              key={t.key}
              className={`overflow-hidden p-0 transition ${
                selected ? "border-brand-500 ring-2 ring-brand-100" : "hover:shadow-md"
              }`}
            >
              <div className="group relative">
                <TemplateFrame token={token} templateKey={t.key} loading={preview.isLoading} />
                {/* The frame is inert (pointer-events off) so a click anywhere on
                    the card selects rather than navigating inside the preview. */}
                <button
                  type="button"
                  onClick={() => setExpanded(t)}
                  className="absolute inset-0 grid place-items-center bg-slate-900/0 opacity-0 transition group-hover:bg-slate-900/40 group-hover:opacity-100"
                >
                  <span className="inline-flex items-center gap-2 rounded-xl bg-white px-4 py-2.5 text-sm font-semibold text-slate-900 shadow-lg">
                    <Maximize2 className="h-4 w-4" />
                    View full size
                  </span>
                </button>
              </div>

              <div className="space-y-3 p-5">
                <div className="flex items-start justify-between gap-3">
                  <div className="min-w-0">
                    <p className="flex items-center gap-2 font-semibold text-slate-900">
                      {t.name}
                      {t.bilingual && (
                        <span className="rounded-full bg-amber-100 px-2 py-0.5 text-[11px] font-medium text-amber-700">
                          Bilingual
                        </span>
                      )}
                    </p>
                    <p className="mt-1 text-sm leading-relaxed text-slate-500">{t.description}</p>
                    {t.best_for && (
                      <p className="mt-2 text-xs font-medium text-slate-400">
                        Best for {t.best_for.toLowerCase()}
                      </p>
                    )}
                  </div>
                  {selected && (
                    <span className="grid h-6 w-6 shrink-0 place-items-center rounded-full bg-brand-600 text-white">
                      <Check className="h-4 w-4" />
                    </span>
                  )}
                </div>
                <Button
                  variant={selected ? "secondary" : "primary"}
                  disabled={selected || choose.isPending}
                  onClick={() => pick(t.key, t.name)}
                >
                  {selected ? "Current template" : "Use this template"}
                </Button>
              </div>
            </Card>
          );
        })}
      </div>

      {expanded && (
        <FullPreview
          template={expanded}
          token={token}
          isCurrent={expanded.key === current}
          busy={choose.isPending}
          onUse={() => pick(expanded.key, expanded.name)}
          onClose={() => setExpanded(null)}
        />
      )}

      <Toast message={toast} />
    </div>
  );
}

/**
 * One template rendered at desktop width, scaled to fit the card.
 *
 * `transform: scale` rather than a smaller viewport: the renderer would
 * otherwise serve its responsive mobile layout, which is not what the principal
 * is choosing between.
 */
function TemplateFrame({
  token,
  templateKey,
  loading,
}: {
  token?: string;
  templateKey: string;
  loading: boolean;
}) {
  return (
    <div className="border-b border-slate-100">
      <SitePreview
        src={token ? previewUrl(token, { template: templateKey, bare: true }) : undefined}
        title={`${templateKey} preview`}
        height={260}
        // Fitted to the card: a fixed 0.3 drew a 384px-wide site in a card that
        // is wider on most screens, leaving half the box empty (Principal
        // BUG-136). The cards of a row share a width, so they still share a scale.
        fit
        loading={loading}
      />
    </div>
  );
}

function FullPreview({
  template,
  token,
  isCurrent,
  busy,
  onUse,
  onClose,
}: {
  template: SiteTemplate;
  token?: string;
  isCurrent: boolean;
  busy: boolean;
  onUse: () => void;
  onClose: () => void;
}) {
  const url = previewUrl(token, { template: template.key });
  return (
    <div className="fixed inset-0 top-[var(--top-h,0px)] left-[var(--nav-w,0px)] z-50 flex flex-col bg-slate-900/70">
      <div className="flex h-full w-full flex-col overflow-hidden bg-white shadow-2xl">
        <div className="flex items-center justify-between gap-4 border-b border-slate-100 px-5 py-3.5">
          <div className="min-w-0">
            <p className="flex items-center gap-2 font-semibold text-slate-900">
              {template.name}
              {isCurrent && (
                <span className="rounded-full bg-brand-100 px-2 py-0.5 text-[11px] font-medium text-brand-700">
                  Current
                </span>
              )}
            </p>
            <p className="truncate text-xs text-slate-400">
              Your content, previewed in this template. Nothing is saved until you choose it.
            </p>
          </div>
          <div className="flex shrink-0 items-center gap-2">
            {url && (
              <a
                href={url}
                target="_blank"
                rel="noreferrer"
                className="inline-flex h-11 items-center gap-2 rounded-xl border border-slate-200 px-4 text-sm font-semibold text-slate-700 transition hover:bg-slate-50"
              >
                <ExternalLink className="h-4 w-4" />
                New tab
              </a>
            )}
            <Button disabled={isCurrent || busy} onClick={onUse}>
              {isCurrent ? "Current template" : "Use this template"}
            </Button>
            <button
              type="button"
              onClick={onClose}
              aria-label="Close preview"
              className="grid h-11 w-11 place-items-center rounded-xl text-slate-400 transition hover:bg-slate-50 hover:text-slate-700"
            >
              <X className="h-5 w-5" />
            </button>
          </div>
        </div>
        {url ? (
          <iframe
            src={url}
            title={`${template.name} full preview`}
            sandbox="allow-same-origin"
            className="h-full w-full flex-1 border-0"
          />
        ) : (
          <div className="grid flex-1 place-items-center text-slate-400">
            <Loader2 className="h-6 w-6 animate-spin" />
          </div>
        )}
      </div>
    </div>
  );
}
