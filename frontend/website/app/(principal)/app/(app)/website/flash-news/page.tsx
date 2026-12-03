"use client";

import { useEffect, useMemo, useState } from "react";
import { Megaphone, Pencil, Plus, Rocket, Trash2 } from "lucide-react";
import Link from "@principal/link";
import { api } from "@skolar/api";
import { ConfirmModal, Toast, useToast } from "@principal/components/actions";
import { Badge, Button, Card, ErrorState, PageHeader, Spinner } from "@principal/components/ui";
import { useSiteMutation, useSiteSettings } from "@principal/lib/site";

const inp =
  "w-full rounded-xl border border-slate-200 px-3.5 py-2.5 text-sm text-slate-800 outline-none placeholder:text-slate-400 focus:border-brand-500 focus:ring-2 focus:ring-brand-100";

/**
 * Website > Flash News — the strip of short announcements that scrolls across
 * the top of the school's public site.
 *
 * The module advertised it and the portal had no screen for it at all, so the
 * only flash news any school could show was whichever line the template shipped
 * with. Items live in the site's own site-wide content (`flash_news`), which is
 * what `publish` copies into `published_content` and the renderer reads — so
 * "saved" and "live" stay two distinct, visible states rather than one.
 *
 * `site.ticker` is written alongside as the joined text of the enabled items.
 * That is the field the templates already render as their marquee, so a school
 * on any template gets its flash news in the strip without a template change.
 */
type FlashItem = {
  id: string;
  text: string;
  link: string;
  enabled: boolean;
};

const SEP = "  ·  ";

function readItems(content: Record<string, unknown> | undefined): FlashItem[] {
  const raw = content?.flash_news;
  if (!Array.isArray(raw)) return [];
  return raw
    .filter((r): r is Record<string, unknown> => !!r && typeof r === "object")
    .map((r, i) => ({
      id: String(r.id ?? `item-${i}`),
      text: String(r.text ?? ""),
      link: String(r.link ?? ""),
      enabled: r.enabled !== false,
    }))
    .filter((r) => r.text);
}

export default function FlashNewsPage() {
  const [toast, notify] = useToast();
  const settings = useSiteSettings();
  const save = useSiteMutation((content: Record<string, unknown>) =>
    api.updateSiteSettings({ content }),
  );
  const [items, setItems] = useState<FlashItem[]>([]);
  const [text, setText] = useState("");
  const [link, setLink] = useState("");
  // The item being edited in the form above (Principal BUG-153).
  const [editingId, setEditingId] = useState<string | null>(null);
  const [confirmId, setConfirmId] = useState<string | null>(null);

  useEffect(() => {
    if (settings.data) setItems(readItems(settings.data.content as Record<string, unknown>));
  }, [settings.data]);

  const live = useMemo(
    () => readItems((settings.data?.content ?? {}) as Record<string, unknown>),
    [settings.data],
  );
  const published = settings.data?.status === "published";

  async function persist(next: FlashItem[], message: string) {
    const content = { ...((settings.data?.content ?? {}) as Record<string, unknown>) };
    content.flash_news = next;
    // The templates' marquee reads one string, so keep it in step with the list.
    content["site.ticker"] = next.filter((i) => i.enabled).map((i) => i.text).join(SEP);
    try {
      await save.mutateAsync(content);
      setItems(next);
      notify(message);
    } catch (e) {
      notify((e as Error).message);
    }
  }

  async function add() {
    if (!text.trim()) return notify("Enter the flash news text");
    const next = editingId
      ? items.map((x) => (x.id === editingId ? { ...x, text: text.trim(), link: link.trim() } : x))
      : [...items, { id: `fn-${Date.now()}`, text: text.trim(), link: link.trim(), enabled: true }];
    await persist(next, editingId ? "Flash news updated. Publish it from the Website overview" : "Flash news added. Publish it from the Website overview");
    setText(""); setLink(""); setEditingId(null);
  }
  const pending = settings.data?.has_unpublished_changes;

  if (settings.isLoading) return <Spinner />;
  if (settings.error) return <ErrorState message={(settings.error as Error).message} />;

  return (
    <div className="w-full space-y-6">
      <PageHeader
        title="Flash News"
        action={
          // Publishing is done in one place, the Website overview (Principal BUG-155).
          <Link href="/website" className="inline-flex h-11 items-center gap-2 rounded-xl bg-brand-600 px-5 text-sm font-semibold text-white transition hover:bg-brand-700">
            <Rocket className="h-4 w-4" />
            {pending || !published ? "Review and publish" : "Website overview"}
          </Link>
        }
      />

      {/* What a visitor will see */}
      <Card className="overflow-hidden p-0">
        <div className="flex items-center gap-3 border-b border-slate-100 px-5 py-3">
          <Megaphone className="h-4 w-4 text-brand-600" />
          <h2 className="font-semibold text-ink-900">Strip preview</h2>
          <Badge tone={published ? "green" : "slate"}>{published ? "Site is live" : "Site not published"}</Badge>
          {published && pending && <Badge tone="amber">Changes not published yet</Badge>}
        </div>
        <div className="flex items-center gap-3 bg-accent-500 px-5 py-3 text-sm font-semibold text-white" data-testid="flash-strip">
          <span className="shrink-0 rounded bg-black/20 px-2 py-0.5 text-[11px] uppercase tracking-widest">Latest</span>
          <span className="truncate">
            {items.filter((i) => i.enabled).map((i) => i.text).join(SEP) || "Nothing to show yet"}
          </span>
        </div>
      </Card>

      {/* Add */}
      <Card className="space-y-4">
        <h2 className="font-semibold text-ink-900">{editingId ? "Edit the flash news item" : "Add a flash news item"}</h2>
        <div className="grid gap-4 sm:grid-cols-[2fr_1fr]">
          <div>
            <label className="mb-1.5 block text-sm font-semibold text-slate-700">Text<span className="text-rose-500"> *</span></label>
            <input value={text} onChange={(e) => setText(e.target.value)} placeholder="Admissions for 2027-28 are open" className={inp} data-testid="flash-text" />
          </div>
          <div>
            <label className="mb-1.5 block text-sm font-semibold text-slate-700">Link (optional)</label>
            <input value={link} onChange={(e) => setLink(e.target.value)} placeholder="/admissions" className={inp} />
          </div>
        </div>
        <div className="flex justify-end gap-2">
          {editingId && (
            <Button variant="secondary" onClick={() => { setEditingId(null); setText(""); setLink(""); }}>Cancel edit</Button>
          )}
          <Button onClick={add} disabled={save.isPending}>
            {editingId ? <><Pencil className="h-4 w-4" /> Save item</> : <><Plus className="h-4 w-4" /> Add item</>}
          </Button>
        </div>
      </Card>

      {/* List */}
      <Card className="p-0">
        <h2 className="border-b border-slate-100 px-5 py-3 font-semibold text-ink-900">Flash news items</h2>
        <div className="overflow-x-auto">
          <table className="w-full min-w-[640px] text-sm">
            <thead>
              <tr className="text-left text-xs font-semibold uppercase tracking-wide text-slate-400">
                <th className="px-5 py-3">Text</th><th className="px-5 py-3">Link</th><th className="px-5 py-3">Shown</th><th className="px-5 py-3 text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {items.length === 0 ? (
                <tr><td colSpan={4} className="px-5 py-10 text-center text-slate-400">No flash news yet.</td></tr>
              ) : items.map((it) => (
                <tr key={it.id} className="hover:bg-slate-50/60">
                  <td className="px-5 py-3 font-medium text-ink-800">{it.text}</td>
                  <td className="px-5 py-3 text-ink-700">{it.link || "—"}</td>
                  <td className="px-5 py-3">
                    <button
                      onClick={() => persist(items.map((x) => (x.id === it.id ? { ...x, enabled: !x.enabled } : x)), it.enabled ? "Item hidden from the strip" : "Item shown on the strip")}
                      className={`inline-flex rounded-full px-2.5 py-0.5 text-xs font-semibold ${it.enabled ? "bg-emerald-50 text-emerald-700" : "bg-slate-100 text-slate-500"}`}
                    >
                      {it.enabled ? "Yes" : "No"}
                    </button>
                  </td>
                  <td className="px-5 py-3 text-right">
                    <button onClick={() => { setEditingId(it.id); setText(it.text); setLink(it.link); window.scrollTo({ top: 0, behavior: "smooth" }); }} aria-label={`Edit ${it.text}`} title="Edit" className="inline-grid h-8 w-8 place-items-center rounded-lg text-slate-400 transition hover:bg-brand-50 hover:text-brand-600">
                      <Pencil className="h-4 w-4" />
                    </button>
                    <button onClick={() => setConfirmId(it.id)} aria-label="Delete" title="Delete" className="inline-grid h-8 w-8 place-items-center rounded-lg text-rose-500 transition hover:bg-rose-50">
                      <Trash2 className="h-4 w-4" />
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        {live.length > 0 && (
          <p className="border-t border-slate-100 px-5 py-3 text-xs text-slate-400">
            Saved items go live the next time you publish the website, from the <Link href="/website" className="font-semibold text-brand-700 hover:underline">Website overview</Link>.
          </p>
        )}
      </Card>

      {confirmId && (
        <ConfirmModal
          title="Delete flash news"
          message="This removes the item from the strip."
          confirmLabel="Delete"
          onClose={() => setConfirmId(null)}
          onConfirm={() => { const id = confirmId; setConfirmId(null); void persist(items.filter((x) => x.id !== id), "Flash news deleted ✓"); }}
        />
      )}
      <Toast message={toast} />
    </div>
  );
}
