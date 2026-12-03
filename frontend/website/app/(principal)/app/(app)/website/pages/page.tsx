"use client";

import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { ChevronDown, ChevronUp, Home, Plus, Trash2 } from "lucide-react";
import { api, type SitePage } from "@skolar/api";
import { ConfirmModal, Toast, useToast } from "@principal/components/actions";
import { Badge, Button, Card, EmptyState, ErrorState, PageHeader, Spinner } from "@principal/components/ui";
import { SitePreview } from "@principal/components/SitePreview";
import { previewUrl, useSiteMutation, useSitePages, usePreviewToken, useSiteUrl } from "@principal/lib/site";

const inp =
  "w-full rounded-xl border border-slate-200 px-3.5 py-2.5 text-sm text-slate-800 outline-none placeholder:text-slate-400 focus:border-brand-500 focus:ring-2 focus:ring-brand-100";

/** Title -> URL slug, matching the backend's ^[a-z0-9-]+$ contract. */
function slugify(title: string): string {
  return title
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 120);
}

/**
 * What the Address box keeps while someone types: a-z, 0-9 and hyphens. Unlike
 * slugify it leaves a trailing hyphen alone, or "about-us" typed key by key
 * would lose its hyphen the moment it was typed and come out "aboutus".
 * slugify tidies the ends when the page is saved.
 */
function typedSlug(value: string): string {
  return value
    .toLowerCase()
    .replace(/[^a-z0-9-]/g, "")
    .replace(/-{2,}/g, "-")
    .replace(/^-+/, "")
    .slice(0, 120);
}

function Lbl({ children }: { children: React.ReactNode }) {
  return <label className="mb-1.5 block text-sm font-semibold text-slate-700">{children}</label>;
}

export default function WebsitePagesPage() {
  const [toast, notify] = useToast();
  const pages = useSitePages();
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [confirmDelete, setConfirmDelete] = useState<SitePage | null>(null);
  const preview = usePreviewToken();
  // Bumped on every save. The preview reads the saved draft, so remounting the
  // frame is what makes an edit show up — without it a principal saves a title
  // and the panel beside them keeps showing the old one.
  const [previewNonce, setPreviewNonce] = useState(0);

  const create = useSiteMutation((body: Parameters<typeof api.createSitePage>[0]) =>
    api.createSitePage(body),
  );
  const update = useSiteMutation(({ id, body }: { id: string; body: Partial<SitePage> }) =>
    api.updateSitePage(id, body),
  );
  const remove = useSiteMutation((id: string) => api.deleteSitePage(id));

  if (pages.isLoading) return <Spinner />;
  if (pages.error) return <ErrorState message={(pages.error as Error).message} />;

  const list = pages.data ?? [];
  const selected = list.find((p) => p.id === selectedId) ?? null;
  const topLevel = list.filter((p) => !p.parent_id);

  async function addPage() {
    const title = "New page";
    // Slugs are unique per parent, so a second "New page" would 409. Number them.
    let slug = slugify(title);
    let n = 1;
    while (list.some((p) => !p.parent_id && p.slug === slug)) slug = `${slugify(title)}-${++n}`;
    try {
      const page = await create.mutateAsync({ title, slug, sort_order: list.length });
      setSelectedId(page.id);
      notify("Page added");
    } catch (e) {
      notify((e as Error).message);
    }
  }

  /** Move a top-level page up or down the menu.
   *
   * The menu's order is `sort_order`, which was only ever set once when a page
   * was created — so a school could add a menu item but never reorder one, and
   * the nav came out in whatever order the pages happened to be made. Swapping
   * the two rows' values is the whole operation; the public nav is built from
   * the same column. */
  async function move(page: SitePage, delta: -1 | 1) {
    const ordered = [...topLevel].sort((a, b) => a.sort_order - b.sort_order);
    const i = ordered.findIndex((p) => p.id === page.id);
    const j = i + delta;
    if (i < 0 || j < 0 || j >= ordered.length) return;
    const a = ordered[i]!;
    const b = ordered[j]!;
    // Equal sort_orders (every page created before this existed) would swap to
    // no visible change, so renumber the whole list as we go.
    const next = [...ordered];
    next[i] = b; next[j] = a;
    try {
      for (let n = 0; n < next.length; n++) {
        if (next[n]!.sort_order !== n) await update.mutateAsync({ id: next[n]!.id, body: { sort_order: n } });
      }
      setPreviewNonce((x) => x + 1);
      notify(`“${page.title}” moved ${delta < 0 ? "up" : "down"} the menu — publish to make it live`);
    } catch (e) {
      notify((e as Error).message);
    }
  }

  async function save(id: string, body: Partial<SitePage>) {
    try {
      await update.mutateAsync({ id, body });
      setPreviewNonce((n) => n + 1);
      notify("Saved — publish to make it live");
    } catch (e) {
      notify((e as Error).message);
    }
  }

  return (
    <div className="w-full space-y-6">
      <PageHeader
        title="Pages"
        action={
          <Button onClick={addPage} disabled={create.isPending}>
            <Plus className="h-4 w-4" />
            Add page
          </Button>
        }
      />

      {list.length === 0 ? (
        <EmptyState
          title="No pages yet"
          hint="Add a page and mark it as the home page to get started."
        />
      ) : (
        <div className="grid gap-6 lg:grid-cols-[16rem_1fr] xl:grid-cols-[16rem_22rem_1fr]">
          <Card className="h-fit">
            <p className="mb-3 text-sm font-semibold text-slate-900">Page tree</p>
            <ul className="space-y-1">
              {[...topLevel].sort((a, b) => a.sort_order - b.sort_order).map((p, i, arr) => (
                <li key={p.id}>
                  <div className="flex items-center gap-1">
                    <div className="min-w-0 flex-1">
                      <PageRow page={p} selected={p.id === selectedId} onSelect={setSelectedId} />
                    </div>
                    <button
                      type="button"
                      onClick={() => move(p, -1)}
                      disabled={i === 0 || update.isPending}
                      aria-label={`Move ${p.title} up`}
                      className="grid h-6 w-6 shrink-0 place-items-center rounded text-slate-400 transition hover:bg-slate-100 hover:text-slate-700 disabled:opacity-30"
                    >
                      <ChevronUp className="h-3.5 w-3.5" />
                    </button>
                    <button
                      type="button"
                      onClick={() => move(p, 1)}
                      disabled={i === arr.length - 1 || update.isPending}
                      aria-label={`Move ${p.title} down`}
                      className="grid h-6 w-6 shrink-0 place-items-center rounded text-slate-400 transition hover:bg-slate-100 hover:text-slate-700 disabled:opacity-30"
                    >
                      <ChevronDown className="h-3.5 w-3.5" />
                    </button>
                  </div>
                  <ul className="ml-4 mt-1 space-y-1 border-l border-slate-100 pl-2">
                    {list
                      .filter((c) => c.parent_id === p.id)
                      .map((c) => (
                        <li key={c.id}>
                          <PageRow page={c} selected={c.id === selectedId} onSelect={setSelectedId} />
                        </li>
                      ))}
                  </ul>
                </li>
              ))}
            </ul>
          </Card>

          {selected ? (
            <FullPageEditor
              key={selected.id}
              id={selected.id}
              siblings={list.filter((p) => p.id !== selected.id && !p.parent_id)}
              onSave={save}
              onDelete={() => setConfirmDelete(selected)}
              saving={update.isPending}
            />
          ) : (
            <Card>
              <p className="text-sm text-slate-500">Select a page to edit it.</p>
            </Card>
          )}

          {/* Below xl there is not enough width for three columns without
              squeezing the form, and a preview too narrow to read is worse
              than none. */}
          <Card className="hidden h-fit overflow-hidden p-0 xl:block">
            <div className="flex items-baseline justify-between px-4 py-3">
              <p className="text-sm font-semibold text-slate-900">Preview</p>
              <p className="text-[11px] text-slate-400">
                {selected ? "Draft — reflects your last save" : ""}
              </p>
            </div>
            {selected ? (
              <SitePreview
                // Remount on either a different page or a save, so the frame
                // refetches instead of showing a cached earlier render.
                key={`${selected.id}:${previewNonce}`}
                src={
                  preview.data?.token
                    ? previewUrl(preview.data.token, { path: selected.path, bare: true })
                    : undefined
                }
                title={`${selected.title} preview`}
                height={520}
                fit
                loading={preview.isLoading}
              />
            ) : (
              <div className="grid h-[520px] place-items-center px-6 text-center text-sm text-slate-400">
                Select a page to preview it.
              </div>
            )}
          </Card>
        </div>
      )}

      {confirmDelete && (
        <ConfirmModal
          title={`Delete "${confirmDelete.title}"?`}
          message={
            list.some((p) => p.parent_id === confirmDelete.id)
              ? "Its sub-pages will be deleted too. This cannot be undone."
              : "This cannot be undone."
          }
          tone="danger"
          confirmLabel="Delete page"
          onClose={() => setConfirmDelete(null)}
          onConfirm={async () => {
            try {
              await remove.mutateAsync(confirmDelete.id);
              if (selectedId === confirmDelete.id) setSelectedId(null);
              notify("Page deleted");
            } catch (e) {
              notify((e as Error).message);
            }
            setConfirmDelete(null);
          }}
        />
      )}

      <Toast message={toast} />
    </div>
  );
}

function PageRow({
  page,
  selected,
  onSelect,
}: {
  page: SitePage;
  selected: boolean;
  onSelect: (id: string) => void;
}) {
  return (
    <button
      type="button"
      onClick={() => onSelect(page.id)}
      className={`flex w-full items-center gap-2 rounded-lg px-3 py-2 text-left text-sm transition ${
        selected ? "bg-brand-50 font-semibold text-brand-700" : "text-slate-700 hover:bg-slate-50"
      }`}
    >
      {page.is_home && <Home className="h-3.5 w-3.5 shrink-0 text-brand-500" />}
      <span className="min-w-0 flex-1 truncate">{page.title}</span>
      {page.has_unpublished_changes && <Badge tone="amber">•</Badge>}
    </button>
  );
}

/** The editor, opened on the page as stored.
 *
 * The page list is loaded with `fields=meta`, so its rows carry an empty
 * `content`. Seeding the form from a list row showed a written page as blank,
 * and Save then wrote the blanks over it. The full page is fetched first, and
 * the form is not shown until it has arrived. */
function FullPageEditor(props: Omit<Parameters<typeof PageEditor>[0], "page"> & { id: string }) {
  const { id, ...rest } = props;
  const q = useQuery({ queryKey: ["site-page", id], queryFn: () => api.sitePage(id) });
  if (q.isLoading) return <Card><Spinner /></Card>;
  if (q.error || !q.data) return <ErrorState message={(q.error as Error | null)?.message ?? "Couldn't load this page"} />;
  return <PageEditor key={q.data.updated_at ?? id} page={q.data} {...rest} />;
}

function PageEditor({
  page,
  siblings,
  onSave,
  onDelete,
  saving,
}: {
  page: SitePage;
  siblings: SitePage[];
  onSave: (id: string, body: Partial<SitePage>) => void;
  onDelete: () => void;
  saving: boolean;
}) {
  const [title, setTitle] = useState(page.title);
  const [slug, setSlug] = useState(page.slug);
  const [navLabel, setNavLabel] = useState(page.nav_label ?? "");
  const [parentId, setParentId] = useState(page.parent_id ?? "");
  const [isHome, setIsHome] = useState(page.is_home);
  const [showInNav, setShowInNav] = useState(page.show_in_nav);
  const [heading, setHeading] = useState(String((page.content.hero as Record<string, unknown>)?.heading ?? ""));
  const [sub, setSub] = useState(String((page.content.hero as Record<string, unknown>)?.sub ?? ""));
  const [body, setBody] = useState(String(page.content.body ?? ""));

  const liveUrl = useSiteUrl(isHome ? "" : page.path);

  return (
    <Card className="space-y-5">
      <div className="flex items-start justify-between gap-4">
        <div className="min-w-0">
          <p className="text-sm font-semibold text-slate-900">Editing page</p>
          <p className="mt-1 break-all text-xs text-slate-400">{liveUrl}</p>
        </div>
        <button
          type="button"
          onClick={onDelete}
          className="inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-sm font-medium text-rose-600 transition hover:bg-rose-50"
        >
          <Trash2 className="h-4 w-4" />
          Delete
        </button>
      </div>

      <div className="grid gap-4 sm:grid-cols-2">
        <div>
          <Lbl>Page title</Lbl>
          <input className={inp} value={title} onChange={(e) => setTitle(e.target.value)} />
        </div>
        <div>
          <Lbl>Address (URL)</Lbl>
          <input
            className={inp}
            // The home page opens at the site's root, whatever its slug says:
            // showing "aboutpage" there only confused (Principal BUG-141).
            value={isHome ? "/" : slug}
            onChange={(e) => setSlug(typedSlug(e.target.value))}
            disabled={isHome}
            placeholder="about-us"
          />
          <p className="mt-1 text-xs text-slate-400">
            {isHome
              ? "The home page always answers your site's root address."
              : "Some addresses (api, static, preview…) are reserved by the platform."}
          </p>
        </div>
        <div>
          <Lbl>Menu label</Lbl>
          <input
            className={inp}
            value={navLabel}
            onChange={(e) => setNavLabel(e.target.value)}
            placeholder={title}
          />
        </div>
        <div>
          <Lbl>Nested under</Lbl>
          <select
            className={inp}
            value={parentId}
            onChange={(e) => setParentId(e.target.value)}
            disabled={isHome}
          >
            <option value="">Top level</option>
            {siblings.map((s) => (
              <option key={s.id} value={s.id}>
                {s.title}
              </option>
            ))}
          </select>
        </div>
      </div>

      <div className="flex flex-wrap gap-5">
        <label className="inline-flex cursor-pointer items-center gap-2 text-sm font-medium text-slate-700">
          <input type="checkbox" checked={isHome} onChange={() => setIsHome((v) => !v)} />
          Home page
        </label>
        <label className="inline-flex cursor-pointer items-center gap-2 text-sm font-medium text-slate-700">
          <input type="checkbox" checked={showInNav} onChange={() => setShowInNav((v) => !v)} />
          Show in menu
        </label>
      </div>

      <div className="space-y-4 border-t border-slate-100 pt-5">
        <div>
          <Lbl>Heading</Lbl>
          <input className={inp} value={heading} onChange={(e) => setHeading(e.target.value)} placeholder={title} />
        </div>
        <div>
          <Lbl>Sub-heading</Lbl>
          <input className={inp} value={sub} onChange={(e) => setSub(e.target.value)} />
        </div>
        <div>
          <Lbl>Body text</Lbl>
          <textarea className={`${inp} min-h-[12rem]`} value={body} onChange={(e) => setBody(e.target.value)} />
        </div>
      </div>

      <div className="flex justify-end border-t border-slate-100 pt-5">
        <Button
          disabled={saving}
          onClick={() =>
            onSave(page.id, {
              title,
              slug: slugify(slug),
              nav_label: navLabel || null,
              parent_id: parentId || null,
              is_home: isHome,
              show_in_nav: showInNav,
              content: { hero: { heading, sub }, body },
            })
          }
        >
          Save changes
        </Button>
      </div>
    </Card>
  );
}
