"use client";

import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent, type ReactNode } from "react";
import {
  ArrowLeft, Bold, Check, Download, ExternalLink, Eye, FileText, Heading2, Heading3, ImagePlus, Italic, Layers, Link2, List,
  ListOrdered, Loader2, LogOut, Mail, Minus, Pencil, Plus, Quote, Save, Star, Trash2, UserPlus, Users, X,
} from "lucide-react";
import { ApiClientError, api, apiFetch, createSessionStore, setAccessToken } from "@skolar/api";
import { Markdown } from "@/components/blog/Markdown";
import type { BlogPost, BlogPostSummary, BlogSection } from "@/lib/blog";

/**
 * /blog-admin — write and publish the skolarbot.com blog.
 *
 * Each writer signs in with their own Skolar login. The backend lets in only the
 * logins the super admin has added as blog writers (and the super admin), and
 * checks on every call, so a removed writer is out at once. The sign-in opens
 * nothing else: no portal, no school data. The super admin also gets a Writers
 * tab here to add and remove writers, and a Subscribers tab listing the emails
 * left in the blog's "Stay updated" box. Posts are Markdown; the preview uses the
 * renderer /blog/[slug] uses.
 */
const API = "/api/blog-admin";
// Its own storage slot: signing in here neither reuses nor replaces a portal
// session kept in the same browser.
const session = createSessionStore("blog");

/** The editor will not take this login: signed out, or not (or no longer) a blog writer. */
class SignedOut extends Error {}

async function call<T>(path: string, init: RequestInit = {}): Promise<T> {
  try {
    return await apiFetch<T>(`${API}${path}`, { ...init, cache: "no-store" });
  } catch (e) {
    // apiFetch has already tried a refresh on 401; a 403 is the writers list saying no.
    if (e instanceof ApiClientError && (e.status === 401 || e.status === 403)) throw new SignedOut(e.message);
    throw e;
  }
}

type Me = { email: string; full_name: string; is_superadmin: boolean };
type AdminPost = BlogPostSummary & { created_by_email: string | null; updated_by_email: string | null };
type Subscriber = { id: string; email: string; source_path: string | null; created_at: string | null };
type Writer = {
  user_id: string; email: string; full_name: string; added_by: string | null; created_at: string | null; posts: number;
};

/** Shrink a photo before upload: 1600px wide is plenty for a cover, and keeps pages fast. */
async function prepareImage(file: File): Promise<Blob> {
  if (file.type === "image/gif" || file.size < 300_000) return file;
  const url = URL.createObjectURL(file);
  try {
    const img = await new Promise<HTMLImageElement>((ok, fail) => { const i = new Image(); i.onload = () => ok(i); i.onerror = fail; i.src = url; });
    const scale = Math.min(1, 1600 / img.width);
    const c = document.createElement("canvas");
    c.width = Math.round(img.width * scale); c.height = Math.round(img.height * scale);
    c.getContext("2d")!.drawImage(img, 0, 0, c.width, c.height);
    const type = file.type === "image/png" ? "image/webp" : "image/jpeg";
    const blob = await new Promise<Blob | null>((ok) => c.toBlob(ok, type, 0.86));
    return blob && blob.size < file.size ? blob : file;
  } catch {
    return file;
  } finally {
    URL.revokeObjectURL(url);
  }
}

type Draft = {
  id?: string; title: string; slug: string; slugTouched: boolean; excerpt: string; body: string;
  section_id: string; cover_image: string; author_name: string; author_role: string; tags: string;
  status: "draft" | "published"; featured: boolean; published_at: string;
};
const EMPTY: Draft = {
  title: "", slug: "", slugTouched: false, excerpt: "", body: "", section_id: "", cover_image: "",
  author_name: "", author_role: "", tags: "", status: "draft", featured: false, published_at: "",
};
const slugify = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 110);
const toLocalInput = (iso: string | null) => {
  if (!iso) return "";
  const d = new Date(iso);
  return new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 16);
};
const when = (iso: string | null) => (iso ? new Date(iso).toLocaleString("en-IN", { day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit" }) : "—");

function statusOf(p: Pick<BlogPostSummary, "status" | "published_at">): { label: string; cls: string } {
  if (p.status !== "published") return { label: "Draft", cls: "bg-slate-100 text-slate-600" };
  if (p.published_at && new Date(p.published_at) > new Date()) return { label: "Scheduled", cls: "bg-amber-100 text-amber-700" };
  return { label: "Published", cls: "bg-site-green-tint text-site-green" };
}

const field = "w-full rounded-[12px] border border-site-navy/15 bg-white px-3.5 py-2.5 text-[14.5px] text-site-navy outline-none placeholder:text-slate-400 focus:border-site-blue focus:ring-2 focus:ring-site-blue/15";
const label = "mb-1.5 block text-[12.5px] font-bold text-site-navy";
const pill = "inline-flex items-center gap-1.5 rounded-full border border-site-navy/15 bg-white px-3.5 py-[7px] text-[13px] font-bold text-site-navy hover:bg-site-tint disabled:opacity-50";
const card = "rounded-[22px] border border-site-navy/[.07] bg-white shadow-site-card";

export default function BlogAdminPage() {
  const [me, setMe] = useState<Me | null>(null);
  const [booting, setBooting] = useState(true);
  const [signInError, setSignInError] = useState("");
  const [tab, setTab] = useState<"posts" | "sections" | "writers" | "subscribers">("posts");
  const [posts, setPosts] = useState<AdminPost[]>([]);
  const [sections, setSections] = useState<BlogSection[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [toast, setToast] = useState("");
  const [editing, setEditing] = useState<Draft | null>(null);
  const [filter, setFilter] = useState<"all" | "Draft" | "Published" | "Scheduled">("all");

  const notify = useCallback((m: string) => { setToast(m); setTimeout(() => setToast(""), 2600); }, []);
  const signOut = useCallback(async (reason = "") => {
    await session.logout();
    setAccessToken(null);
    setMe(null); setPosts([]); setSections([]); setEditing(null); setTab("posts");
    setSignInError(reason);
  }, []);
  const fail = useCallback((e: unknown) => {
    if (e instanceof SignedOut) { void signOut(e.message); return; }
    setError(e instanceof Error ? e.message : String(e));
  }, [signOut]);

  // Pick up a session kept from an earlier visit; install() renews it ahead of expiry.
  useEffect(() => {
    const teardown = session.install({ onExpired: () => { setMe(null); setSignInError("Your session ended. Sign in again."); } });
    void (async () => {
      try {
        const r = await session.restore();
        if (r.ok) setMe(await call<Me>("/me"));
      } catch (e) {
        if (e instanceof SignedOut) await signOut(e.message);
      } finally {
        setBooting(false);
      }
    })();
    return teardown;
  }, [signOut]);

  async function signIn(email: string, password: string) {
    setSignInError("");
    const pair = await api.login(email, password);
    setAccessToken(pair.access_token);
    session.setRefresh(pair.refresh_token);
    try {
      const user = await api.me();
      const who = await call<Me>("/me");
      session.save({ token: pair.access_token, refresh: pair.refresh_token, user, school: null });
      setMe(who);
    } catch (e) {
      // Right password, but not a writer: leave no session behind for a login the editor refused.
      await session.logout();
      setAccessToken(null);
      throw e;
    }
  }

  const load = useCallback(async () => {
    setLoading(true); setError("");
    try {
      const [p, s] = await Promise.all([call<AdminPost[]>("/posts"), call<BlogSection[]>("/sections")]);
      setPosts(p); setSections(s);
    } catch (e) { fail(e); } finally { setLoading(false); }
  }, [fail]);
  useEffect(() => { if (me) void load(); }, [me, load]);

  async function openPost(id: string) {
    setError("");
    try {
      const p = await call<BlogPost>(`/posts/${id}`);
      setEditing({
        id: p.id, title: p.title, slug: p.slug, slugTouched: true, excerpt: p.excerpt, body: p.body,
        section_id: p.section?.id ?? "", cover_image: p.cover_image, author_name: p.author_name, author_role: p.author_role,
        tags: p.tags.join(", "), status: p.status, featured: p.featured, published_at: toLocalInput(p.published_at),
      });
    } catch (e) { fail(e); }
  }
  async function removePost(p: BlogPostSummary) {
    if (!window.confirm(`Delete "${p.title}"? This cannot be undone.`)) return;
    try { await call(`/posts/${p.id}`, { method: "DELETE" }); notify("Post deleted"); await load(); } catch (e) { fail(e); }
  }

  if (booting) {
    return (
      <main className="grid min-h-screen place-items-center bg-site-dark px-6">
        <p className="flex items-center gap-2 text-[15px] font-semibold text-white/80"><Loader2 className="h-4 w-4 animate-spin" /> Opening the blog editor…</p>
      </main>
    );
  }
  if (!me) return <SignIn onSignIn={signIn} notice={signInError} />;

  return (
    <main className="min-h-screen bg-site-tint">
      <header className="sticky top-0 z-20 border-b border-site-navy/10 bg-white/90 backdrop-blur">
        <div className="mx-auto flex max-w-[1500px] flex-wrap items-center justify-between gap-3 px-4 py-3 sm:px-6">
          <div className="flex items-center gap-3">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src="/skolarbot-mark.png" alt="" className="h-9 w-9 object-contain" />
            <div>
              <p className="text-[17px] font-extrabold leading-none text-site-navy">Blog editor</p>
              <p className="mt-[3px] text-[12px] font-semibold text-site-navy/60">Posts and sections for skolarbot.com/blog</p>
            </div>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <span className="hidden max-w-[260px] truncate text-[13px] font-semibold text-site-navy/70 sm:inline" title={me.email}>
              {me.full_name || me.email}{me.is_superadmin ? " · Super admin" : ""}
            </span>
            <a href="/blog" target="_blank" rel="noopener noreferrer" className={pill}><ExternalLink className="h-4 w-4" /> View blog</a>
            <button type="button" onClick={() => void signOut()} className="inline-flex items-center gap-1 rounded-full px-3 py-[7px] text-[13px] font-bold text-site-navy/60 hover:text-site-navy">
              <LogOut className="h-4 w-4" /> Sign out
            </button>
          </div>
        </div>
      </header>

      <div className="mx-auto max-w-[1500px] space-y-5 px-4 py-6 sm:px-6">
        {error && (
          <p className="flex items-start justify-between gap-3 rounded-[14px] border border-red-200 bg-red-50 px-4 py-3 text-[14px] font-semibold text-red-700">
            {error}<button type="button" onClick={() => setError("")} aria-label="Dismiss"><X className="h-4 w-4" /></button>
          </p>
        )}

        {editing ? (
          <Editor key={editing.id ?? "new"} initial={editing} sections={sections} onFail={fail} notify={notify}
            onClose={() => { setEditing(null); void load(); }} />
        ) : (
          <>
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex rounded-full border border-site-navy/15 bg-white p-[3px]">
                {([["posts", "Posts", FileText], ["sections", "Sections", Layers], ["writers", "Writers", Users],
                  ["subscribers", "Subscribers", Mail]] as const)
                  .filter(([k]) => (k !== "writers" && k !== "subscribers") || me.is_superadmin)
                  .map(([k, l, Icon]) => (
                  <button key={k} type="button" onClick={() => setTab(k)}
                    className={`inline-flex items-center gap-1.5 rounded-full px-4 py-[7px] text-[13.5px] font-bold ${tab === k ? "bg-site-navy text-white" : "text-site-navy/70 hover:bg-site-tint"}`}>
                    <Icon className="h-4 w-4" /> {l}
                  </button>
                ))}
              </div>
              {tab === "posts" && (
                <button type="button" onClick={() => setEditing({ ...EMPTY, section_id: sections[0]?.id ?? "" })}
                  className="inline-flex items-center gap-1.5 rounded-full bg-site-cta px-5 py-2.5 text-[14px] font-bold text-white shadow-[0_10px_24px_rgba(242,106,33,.3)]">
                  <Plus className="h-4 w-4" /> New post
                </button>
              )}
            </div>
            {tab === "posts"
              ? <PostList posts={posts} loading={loading} filter={filter} setFilter={setFilter} onEdit={openPost} onDelete={removePost} />
              : tab === "sections"
                ? <Sections sections={sections} onChanged={load} onFail={fail} notify={notify} />
                : tab === "writers"
                  ? <Writers onFail={fail} notify={notify} />
                  : <Subscribers onFail={fail} notify={notify} />}
          </>
        )}
      </div>

      {toast && (
        <div className="fixed bottom-6 left-1/2 z-50 inline-flex -translate-x-1/2 items-center gap-2 rounded-full bg-site-navy px-5 py-2.5 text-[14px] font-semibold text-white shadow-lg">
          <Check className="h-4 w-4 text-site-green-light" /> {toast}
        </div>
      )}
    </main>
  );
}

/* ------------------------------------------------------------------ posts list */
function PostList({ posts, loading, filter, setFilter, onEdit, onDelete }: {
  posts: AdminPost[]; loading: boolean; filter: string; setFilter: (f: "all" | "Draft" | "Published" | "Scheduled") => void;
  onEdit: (id: string) => void; onDelete: (p: BlogPostSummary) => void;
}) {
  const counts = useMemo(() => {
    const c: Record<string, number> = { all: posts.length, Draft: 0, Published: 0, Scheduled: 0 };
    for (const p of posts) c[statusOf(p).label]! += 1;
    return c;
  }, [posts]);
  const shown = filter === "all" ? posts : posts.filter((p) => statusOf(p).label === filter);
  return (
    <section className={`${card} overflow-hidden`}>
      <div className="flex flex-wrap gap-2 border-b border-site-navy/[.07] px-5 py-4">
        {(["all", "Published", "Scheduled", "Draft"] as const).map((f) => (
          <button key={f} type="button" onClick={() => setFilter(f)}
            className={`rounded-full px-3.5 py-1.5 text-[13px] font-bold ${filter === f ? "bg-site-blue-tint text-site-blue" : "text-site-navy/60 hover:bg-site-tint"}`}>
            {f === "all" ? "All" : f} <span className="ml-1 tabular-nums opacity-70">{counts[f]}</span>
          </button>
        ))}
      </div>
      {loading && posts.length === 0 ? (
        <p className="flex items-center justify-center gap-2 px-5 py-14 text-site-navy/60"><Loader2 className="h-4 w-4 animate-spin" /> Loading posts…</p>
      ) : shown.length === 0 ? (
        <div className="px-5 py-14 text-center">
          <FileText className="mx-auto h-8 w-8 text-site-navy/25" />
          <p className="mt-3 text-[15px] font-bold text-site-navy">{posts.length ? "Nothing in this filter" : "No posts yet"}</p>
          <p className="mt-1 text-[13.5px] text-site-navy/60">{posts.length ? "Pick another filter above." : "Create sections first if you want them, then write your first post."}</p>
        </div>
      ) : (
        <ul className="divide-y divide-site-navy/[.06]">
          {shown.map((p) => {
            const st = statusOf(p);
            return (
              <li key={p.id} className="flex flex-wrap items-center gap-4 px-5 py-4 hover:bg-site-tint/60">
                <div className="h-14 w-24 shrink-0 overflow-hidden rounded-[10px] bg-site-tint">
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  {p.cover_image ? <img src={p.cover_image} alt="" className="h-full w-full object-cover" /> : <div className="grid h-full place-items-center"><FileText className="h-5 w-5 text-site-navy/25" /></div>}
                </div>
                <div className="min-w-[220px] flex-1">
                  <button type="button" onClick={() => onEdit(p.id)} className="text-left text-[15.5px] font-bold text-site-navy hover:text-site-blue">{p.title}</button>
                  <div className="mt-1 flex flex-wrap items-center gap-2 text-[12.5px] text-site-navy/60">
                    <span className={`rounded-full px-2 py-[2px] font-bold ${st.cls}`}>{st.label}</span>
                    {p.featured && <span className="inline-flex items-center gap-1 rounded-full bg-site-orange-tint px-2 py-[2px] font-bold text-site-orange-dark"><Star className="h-3 w-3" /> Featured</span>}
                    <span>{p.section?.name ?? "No section"}</span>
                    <span aria-hidden>·</span>
                    <span>{st.label === "Draft" ? `Edited ${when(p.updated_at)}` : `${st.label === "Scheduled" ? "Goes live" : "Published"} ${when(p.published_at)}`}</span>
                    {p.updated_by_email && (<><span aria-hidden>·</span><span>Last saved by {p.updated_by_email}</span></>)}
                  </div>
                </div>
                <div className="flex items-center gap-2">
                  {st.label === "Published" && <a href={`/blog/${p.slug}`} target="_blank" rel="noopener noreferrer" className={pill}><Eye className="h-4 w-4" /> View</a>}
                  <button type="button" onClick={() => onEdit(p.id)} className={pill}><Pencil className="h-4 w-4" /> Edit</button>
                  <button type="button" onClick={() => onDelete(p)} className="grid h-9 w-9 place-items-center rounded-full text-site-navy/50 hover:bg-red-50 hover:text-red-600" aria-label={`Delete ${p.title}`}><Trash2 className="h-4 w-4" /></button>
                </div>
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}

/* ------------------------------------------------------------------ editor */
function Editor({ initial, sections, onClose, onFail, notify }: {
  initial: Draft; sections: BlogSection[]; onClose: () => void; onFail: (e: unknown) => void; notify: (m: string) => void;
}) {
  const [d, setD] = useState<Draft>(initial);
  const [saved, setSaved] = useState<Draft>(initial);
  const [mode, setMode] = useState<"write" | "split" | "preview">("split");
  const [busy, setBusy] = useState(false);
  const [uploading, setUploading] = useState<"" | "cover" | "inline">("");
  const [err, setErr] = useState("");
  const bodyRef = useRef<HTMLTextAreaElement>(null);
  const coverRef = useRef<HTMLInputElement>(null);
  const inlineRef = useRef<HTMLInputElement>(null);
  const dirty = JSON.stringify(d) !== JSON.stringify(saved);
  const set = <K extends keyof Draft>(k: K, v: Draft[K]) => setD((p) => ({ ...p, [k]: v }));
  const words = useMemo(() => (d.body.match(/\w+/g) ?? []).length, [d.body]);

  useEffect(() => {
    const warn = (e: BeforeUnloadEvent) => { if (dirty) e.preventDefault(); };
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [dirty]);

  function wrap(before: string, after = before, placeholder = "text") {
    const ta = bodyRef.current;
    if (!ta) return;
    const { selectionStart: s, selectionEnd: e, value } = ta;
    const sel = value.slice(s, e) || placeholder;
    const next = value.slice(0, s) + before + sel + after + value.slice(e);
    set("body", next);
    requestAnimationFrame(() => { ta.focus(); ta.setSelectionRange(s + before.length, s + before.length + sel.length); });
  }
  function linePrefix(prefix: string) {
    const ta = bodyRef.current;
    if (!ta) return;
    const { selectionStart: s, selectionEnd: e, value } = ta;
    const start = value.lastIndexOf("\n", s - 1) + 1;
    const block = value.slice(start, e) || "";
    const lines = (block || "text").split("\n").map((l, i) => (prefix === "1. " ? `${i + 1}. ` : prefix) + l.replace(/^(#{1,4}\s|>\s|[-*]\s|\d+\.\s)/, ""));
    const next = value.slice(0, start) + lines.join("\n") + value.slice(e);
    set("body", next);
    requestAnimationFrame(() => ta.focus());
  }
  function insert(text: string) {
    const ta = bodyRef.current;
    const v = d.body;
    const at = ta ? ta.selectionStart : v.length;
    set("body", v.slice(0, at) + text + v.slice(at));
    requestAnimationFrame(() => { ta?.focus(); ta?.setSelectionRange(at + text.length, at + text.length); });
  }

  async function upload(file: File | undefined, where: "cover" | "inline") {
    if (!file) return;
    if (!file.type.startsWith("image/")) { setErr("Choose an image file."); return; }
    setUploading(where); setErr("");
    try {
      const blob = await prepareImage(file);
      const fd = new FormData();
      fd.append("file", blob, file.name);
      const r = await call<{ url: string }>("/images", { method: "POST", body: fd });
      if (where === "cover") set("cover_image", r.url);
      else insert(`\n\n![${file.name.replace(/\.[a-z0-9]+$/i, "").replace(/[-_]+/g, " ")}](${r.url})\n\n`);
    } catch (e) {
      if (e instanceof SignedOut) onFail(e); else setErr(e instanceof Error ? e.message : String(e));
    } finally { setUploading(""); }
  }

  async function save(status?: "draft" | "published") {
    const next = status ? { ...d, status } : d;
    if (!next.title.trim()) { setErr("Give the post a title."); return; }
    if (next.status === "published" && !next.body.trim()) { setErr("Write the post before publishing it."); return; }
    setBusy(true); setErr("");
    try {
      const payload = {
        title: next.title, slug: next.slug || slugify(next.title), excerpt: next.excerpt, body: next.body,
        section_id: next.section_id || null, cover_image: next.cover_image, author_name: next.author_name, author_role: next.author_role,
        tags: next.tags.split(",").map((t) => t.trim()).filter(Boolean), status: next.status, featured: next.featured,
        published_at: next.published_at ? new Date(next.published_at).toISOString() : null,
      };
      const p = await call<BlogPost>(next.id ? `/posts/${next.id}` : "/posts", { method: next.id ? "PUT" : "POST", body: JSON.stringify(payload) });
      const fresh: Draft = { ...next, id: p.id, slug: p.slug, slugTouched: true, status: p.status, published_at: toLocalInput(p.published_at) };
      setD(fresh); setSaved(fresh);
      notify(p.status === "published" ? (statusOf(p).label === "Scheduled" ? "Scheduled" : "Published") : "Draft saved");
    } catch (e) {
      if (e instanceof SignedOut) onFail(e); else setErr(e instanceof Error ? e.message : String(e));
    } finally { setBusy(false); }
  }

  function close() {
    if (dirty && !window.confirm("You have unsaved changes. Leave without saving?")) return;
    onClose();
  }

  const st = statusOf({ status: saved.status, published_at: saved.published_at ? new Date(saved.published_at).toISOString() : null });
  const tool = (title: string, icon: ReactNode, onClick: () => void) => (
    <button type="button" title={title} aria-label={title} onClick={onClick} className="grid h-8 w-8 place-items-center rounded-[8px] text-site-navy/70 hover:bg-site-tint hover:text-site-navy">{icon}</button>
  );

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <button type="button" onClick={close} className={pill}><ArrowLeft className="h-4 w-4" /> All posts</button>
        <div className="flex flex-wrap items-center gap-2">
          <span className={`rounded-full px-2.5 py-1 text-[12px] font-bold ${saved.id ? st.cls : "bg-slate-100 text-slate-600"}`}>{saved.id ? st.label : "New"}</span>
          {dirty && <span className="text-[12.5px] font-semibold text-amber-600">Unsaved changes</span>}
          {saved.id && saved.status === "published" && st.label === "Published" && (
            <a href={`/blog/${saved.slug}`} target="_blank" rel="noopener noreferrer" className={pill}><Eye className="h-4 w-4" /> View live</a>
          )}
          <button type="button" disabled={busy} onClick={() => save("draft")} className={pill}>
            {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <Save className="h-4 w-4" />} {d.status === "published" ? "Unpublish" : "Save draft"}
          </button>
          <button type="button" disabled={busy} onClick={() => save("published")}
            className="inline-flex items-center gap-1.5 rounded-full bg-site-cta px-5 py-[8px] text-[13.5px] font-bold text-white shadow-[0_10px_24px_rgba(242,106,33,.3)] disabled:opacity-60">
            <Check className="h-4 w-4" /> {saved.status === "published" ? "Update" : "Publish"}
          </button>
        </div>
      </div>
      {err && <p className="rounded-[14px] border border-red-200 bg-red-50 px-4 py-3 text-[14px] font-semibold text-red-700">{err}</p>}

      <div className="grid gap-5 xl:grid-cols-[minmax(0,1fr)_340px]">
        <div className={`${card} min-w-0 p-5 sm:p-6`}>
          <input value={d.title} onChange={(e) => setD((p) => ({ ...p, title: e.target.value, slug: p.slugTouched ? p.slug : slugify(e.target.value) }))}
            placeholder="Post title" aria-label="Post title"
            className="w-full bg-transparent text-[clamp(24px,2.4vw,34px)] font-extrabold tracking-[-.02em] text-site-navy outline-none placeholder:text-site-navy/25" />
          <textarea value={d.excerpt} onChange={(e) => set("excerpt", e.target.value)} maxLength={400} rows={2}
            placeholder="A one or two sentence summary. It shows on the blog's cards, under the title, and in search results."
            aria-label="Summary" className="mt-3 w-full resize-none bg-transparent text-[16px] leading-relaxed text-site-navy/80 outline-none placeholder:text-site-navy/35" />

          <div className="mt-4 flex flex-wrap items-center justify-between gap-2 rounded-[14px] border border-site-navy/10 bg-site-tint/60 px-2 py-1.5">
            <div className="flex flex-wrap items-center gap-0.5">
              {tool("Heading", <Heading2 className="h-4 w-4" />, () => linePrefix("## "))}
              {tool("Subheading", <Heading3 className="h-4 w-4" />, () => linePrefix("### "))}
              <span className="mx-1 h-5 w-px bg-site-navy/10" />
              {tool("Bold", <Bold className="h-4 w-4" />, () => wrap("**"))}
              {tool("Italic", <Italic className="h-4 w-4" />, () => wrap("*"))}
              {tool("Link", <Link2 className="h-4 w-4" />, () => wrap("[", "](https://)", "link text"))}
              <span className="mx-1 h-5 w-px bg-site-navy/10" />
              {tool("Bulleted list", <List className="h-4 w-4" />, () => linePrefix("- "))}
              {tool("Numbered list", <ListOrdered className="h-4 w-4" />, () => linePrefix("1. "))}
              {tool("Quote", <Quote className="h-4 w-4" />, () => linePrefix("> "))}
              {tool("Divider", <Minus className="h-4 w-4" />, () => insert("\n\n---\n\n"))}
              {tool("Insert image", uploading === "inline" ? <Loader2 className="h-4 w-4 animate-spin" /> : <ImagePlus className="h-4 w-4" />, () => inlineRef.current?.click())}
              <input ref={inlineRef} type="file" accept="image/*" hidden onChange={(e) => { void upload(e.target.files?.[0], "inline"); e.target.value = ""; }} />
            </div>
            <div className="flex rounded-full border border-site-navy/10 bg-white p-[2px]">
              {(["write", "split", "preview"] as const).map((m) => (
                <button key={m} type="button" onClick={() => setMode(m)}
                  className={`rounded-full px-3 py-1 text-[12.5px] font-bold capitalize ${mode === m ? "bg-site-navy text-white" : "text-site-navy/60"} ${m === "split" ? "hidden lg:block" : ""}`}>{m}</button>
              ))}
            </div>
          </div>

          <div className={`mt-3 grid gap-4 ${mode === "split" ? "lg:grid-cols-2" : ""}`}>
            {mode !== "preview" && (
              <textarea ref={bodyRef} value={d.body} onChange={(e) => set("body", e.target.value)} aria-label="Post body"
                placeholder={"Write the post in Markdown.\n\n## A heading\n\nA paragraph with **bold**, *italic* and a [link](https://skolarbot.com).\n\n- A point\n- Another point\n\n> A quote that stands out."}
                className="min-h-[560px] w-full resize-y rounded-[14px] border border-site-navy/10 bg-white p-4 font-mono text-[14px] leading-[1.7] text-site-navy outline-none focus:border-site-blue focus:ring-2 focus:ring-site-blue/15" />
            )}
            {mode !== "write" && (
              <div className={`min-h-[560px] overflow-auto rounded-[14px] border border-site-navy/10 bg-white p-6 ${mode === "split" ? "hidden lg:block lg:max-h-[80vh]" : ""}`}>
                {d.body.trim() ? <Markdown source={d.body} /> : <p className="text-[14px] text-site-navy/40">The preview appears here as you write.</p>}
              </div>
            )}
          </div>
          <p className="mt-2 text-right text-[12px] font-medium text-site-navy/50">{words.toLocaleString("en-IN")} words · {Math.max(1, Math.round(words / 220))} min read</p>
        </div>

        <aside className="space-y-4">
          <div className={`${card} p-5`}>
            <p className="text-[14px] font-extrabold text-site-navy">Publishing</p>
            <label className="mt-4 block">
              <span className={label}>Publish date</span>
              <input type="datetime-local" value={d.published_at} onChange={(e) => set("published_at", e.target.value)} className={field} />
              <span className="mt-1 block text-[12px] text-site-navy/55">Empty means now. A future date schedules the post: it goes live then.</span>
            </label>
            <label className="mt-4 flex cursor-pointer items-center justify-between gap-3 rounded-[12px] border border-site-navy/10 px-3.5 py-3">
              <span>
                <span className="block text-[13.5px] font-bold text-site-navy">Feature this post</span>
                <span className="block text-[12px] text-site-navy/55">Shown large at the top of the blog</span>
              </span>
              <input type="checkbox" checked={d.featured} onChange={(e) => set("featured", e.target.checked)} className="h-5 w-5 accent-[#F26A21]" />
            </label>
          </div>

          <div className={`${card} p-5`}>
            <p className="text-[14px] font-extrabold text-site-navy">Cover image</p>
            <div className="mt-3 overflow-hidden rounded-[14px] border border-dashed border-site-navy/15 bg-site-tint">
              {d.cover_image ? (
                // eslint-disable-next-line @next/next/no-img-element
                <img src={d.cover_image} alt="Cover" className="aspect-[16/9] w-full object-cover" />
              ) : (
                <button type="button" onClick={() => coverRef.current?.click()} className="grid aspect-[16/9] w-full place-items-center text-site-navy/50 hover:text-site-blue">
                  <span className="flex flex-col items-center gap-1.5 text-[13px] font-semibold">
                    {uploading === "cover" ? <Loader2 className="h-6 w-6 animate-spin" /> : <ImagePlus className="h-6 w-6" />} Upload a cover
                  </span>
                </button>
              )}
            </div>
            {d.cover_image && (
              <div className="mt-2 flex gap-3 text-[12.5px] font-bold">
                <button type="button" onClick={() => coverRef.current?.click()} className="text-site-blue hover:underline">{uploading === "cover" ? "Uploading…" : "Replace"}</button>
                <button type="button" onClick={() => set("cover_image", "")} className="text-site-navy/50 hover:text-site-navy">Remove</button>
              </div>
            )}
            <input ref={coverRef} type="file" accept="image/*" hidden onChange={(e) => { void upload(e.target.files?.[0], "cover"); e.target.value = ""; }} />
            <p className="mt-2 text-[12px] text-site-navy/55">Wide images work best (16:9). Large photos are resized before upload.</p>
          </div>

          <div className={`${card} space-y-4 p-5`}>
            <p className="text-[14px] font-extrabold text-site-navy">Details</p>
            <label className="block">
              <span className={label}>Section</span>
              <select value={d.section_id} onChange={(e) => set("section_id", e.target.value)} className={field}>
                <option value="">No section</option>
                {sections.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
              </select>
              {sections.length === 0 && <span className="mt-1 block text-[12px] text-site-navy/55">Add sections from the Sections tab.</span>}
            </label>
            <label className="block">
              <span className={label}>Address</span>
              <div className="flex items-center rounded-[12px] border border-site-navy/15 bg-white focus-within:border-site-blue focus-within:ring-2 focus-within:ring-site-blue/15">
                <span className="pl-3.5 text-[13px] text-site-navy/45">/blog/</span>
                <input value={d.slug} onChange={(e) => setD((p) => ({ ...p, slug: slugify(e.target.value), slugTouched: true }))}
                  className="w-full bg-transparent py-2.5 pr-3.5 text-[14px] text-site-navy outline-none" placeholder="post-address" />
              </div>
              {saved.id && saved.status === "published" && d.slug !== saved.slug && <span className="mt-1 block text-[12px] font-semibold text-amber-600">Changing a live post&apos;s address breaks links already shared.</span>}
            </label>
            <label className="block">
              <span className={label}>Author</span>
              <input value={d.author_name} onChange={(e) => set("author_name", e.target.value)} className={field} placeholder="Name shown on the post" maxLength={120} />
            </label>
            <label className="block">
              <span className={label}>Author&apos;s role</span>
              <input value={d.author_role} onChange={(e) => set("author_role", e.target.value)} className={field} placeholder="e.g. Product team" maxLength={120} />
            </label>
            <label className="block">
              <span className={label}>Tags</span>
              <input value={d.tags} onChange={(e) => set("tags", e.target.value)} className={field} placeholder="attendance, parents, ai" />
              <span className="mt-1 block text-[12px] text-site-navy/55">Separate with commas. Readers can click a tag to see related posts.</span>
            </label>
          </div>
        </aside>
      </div>
    </div>
  );
}

/* ------------------------------------------------------------------ sections */
function Sections({ sections, onChanged, onFail, notify }: {
  sections: BlogSection[]; onChanged: () => Promise<void>; onFail: (e: unknown) => void; notify: (m: string) => void;
}) {
  const blank = { id: "", name: "", slug: "", description: "", sort_order: 0 };
  const [form, setForm] = useState(blank);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (!form.name.trim()) { setErr("Give the section a name."); return; }
    setBusy(true); setErr("");
    try {
      const body = JSON.stringify({ name: form.name, slug: form.slug, description: form.description, sort_order: Number(form.sort_order) || 0 });
      await call(form.id ? `/sections/${form.id}` : "/sections", { method: form.id ? "PUT" : "POST", body });
      notify(form.id ? "Section updated" : "Section added");
      setForm(blank);
      await onChanged();
    } catch (e2) {
      if (e2 instanceof SignedOut) onFail(e2); else setErr(e2 instanceof Error ? e2.message : String(e2));
    } finally { setBusy(false); }
  }
  async function remove(s: BlogSection) {
    if (!window.confirm(`Delete the section "${s.name}"?`)) return;
    setErr("");
    try { await call(`/sections/${s.id}`, { method: "DELETE" }); notify("Section deleted"); await onChanged(); }
    catch (e) { if (e instanceof SignedOut) onFail(e); else setErr(e instanceof Error ? e.message : String(e)); }
  }

  return (
    <div className="grid gap-5 lg:grid-cols-[minmax(0,1fr)_380px]">
      <section className={`${card} overflow-hidden`}>
        <div className="border-b border-site-navy/[.07] px-5 py-4">
          <h2 className="text-[15px] font-extrabold text-site-navy">Sections</h2>
          <p className="text-[12.5px] font-medium text-site-navy/60">The tabs readers use to browse the blog, in this order. A section shows on the blog once it has a published post.</p>
        </div>
        {sections.length === 0 ? (
          <div className="px-5 py-14 text-center">
            <Layers className="mx-auto h-8 w-8 text-site-navy/25" />
            <p className="mt-3 text-[15px] font-bold text-site-navy">No sections yet</p>
            <p className="mt-1 text-[13.5px] text-site-navy/60">For example: Product updates, For principals, Teaching with AI.</p>
          </div>
        ) : (
          <ul className="divide-y divide-site-navy/[.06]">
            {sections.map((s) => (
              <li key={s.id} className="flex flex-wrap items-center gap-4 px-5 py-4">
                <span className="grid h-9 w-9 shrink-0 place-items-center rounded-[10px] bg-site-tint text-[13px] font-bold tabular-nums text-site-navy/60">{s.sort_order}</span>
                <div className="min-w-[200px] flex-1">
                  <p className="text-[15px] font-bold text-site-navy">{s.name} <span className="ml-1 text-[12.5px] font-medium text-site-navy/45">/blog?section={s.slug}</span></p>
                  {s.description && <p className="mt-0.5 text-[13px] text-site-navy/65">{s.description}</p>}
                </div>
                <span className="text-[13px] font-semibold tabular-nums text-site-navy/60">{s.posts ?? 0} post{s.posts === 1 ? "" : "s"}</span>
                <div className="flex items-center gap-2">
                  <button type="button" onClick={() => { setErr(""); setForm({ id: s.id, name: s.name, slug: s.slug, description: s.description, sort_order: s.sort_order }); }} className={pill}><Pencil className="h-4 w-4" /> Edit</button>
                  <button type="button" onClick={() => remove(s)} className="grid h-9 w-9 place-items-center rounded-full text-site-navy/50 hover:bg-red-50 hover:text-red-600" aria-label={`Delete ${s.name}`}><Trash2 className="h-4 w-4" /></button>
                </div>
              </li>
            ))}
          </ul>
        )}
      </section>

      <form onSubmit={submit} className={`${card} h-fit space-y-4 p-5`}>
        <div className="flex items-center justify-between">
          <p className="text-[15px] font-extrabold text-site-navy">{form.id ? "Edit section" : "Add a section"}</p>
          {form.id && <button type="button" onClick={() => { setForm(blank); setErr(""); }} className="text-[12.5px] font-bold text-site-navy/50 hover:text-site-navy">Cancel</button>}
        </div>
        <label className="block"><span className={label}>Name</span>
          <input value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} className={field} placeholder="For principals" maxLength={80} /></label>
        <label className="block"><span className={label}>Address (optional)</span>
          <input value={form.slug} onChange={(e) => setForm({ ...form, slug: e.target.value })} className={field} placeholder={slugify(form.name) || "for-principals"} maxLength={80} /></label>
        <label className="block"><span className={label}>Description</span>
          <textarea value={form.description} onChange={(e) => setForm({ ...form, description: e.target.value })} rows={3} maxLength={300} className={field}
            placeholder="Shown under the heading when a reader opens this section." /></label>
        <label className="block"><span className={label}>Order</span>
          <input type="number" value={form.sort_order} onChange={(e) => setForm({ ...form, sort_order: Number(e.target.value) })} className={field} />
          <span className="mt-1 block text-[12px] text-site-navy/55">Lower numbers come first.</span></label>
        {err && <p className="rounded-[12px] bg-red-50 px-3 py-2 text-[13px] font-semibold text-red-700">{err}</p>}
        <button type="submit" disabled={busy} className="inline-flex w-full items-center justify-center gap-1.5 rounded-full bg-site-navy py-2.5 text-[14px] font-bold text-white hover:bg-site-blue disabled:opacity-60">
          {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : form.id ? <Save className="h-4 w-4" /> : <Plus className="h-4 w-4" />} {form.id ? "Save section" : "Add section"}
        </button>
      </form>
    </div>
  );
}

/* ------------------------------------------------------------------ sign in */
function SignIn({ onSignIn, notice }: { onSignIn: (email: string, password: string) => Promise<void>; notice: string }) {
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (!email.trim() || !password) return;
    setBusy(true); setErr("");
    try {
      await onSignIn(email.trim(), password);
    } catch (e2) {
      setErr(e2 instanceof Error ? e2.message : String(e2));
      setPassword("");
    } finally {
      setBusy(false);
    }
  }

  const shown = err || notice;
  return (
    <main className="grid min-h-screen place-items-center bg-site-dark px-6">
      <form onSubmit={submit} className="w-full max-w-[420px] rounded-[28px] bg-white p-8 shadow-[0_30px_80px_rgba(0,0,0,.45)]">
        <div className="flex items-center gap-3">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src="/skolarbot-mark.png" alt="" className="h-10 w-10 object-contain" />
          <div>
            <p className="text-[18px] font-extrabold text-site-navy">Blog editor</p>
            <p className="text-[13px] font-medium text-site-navy/65">Write and publish on skolarbot.com/blog</p>
          </div>
        </div>
        <label className="mt-6 block">
          <span className="mb-[6px] block text-[13px] font-bold text-site-navy">Email</span>
          <input id="blog-email" type="email" autoComplete="username" autoFocus value={email} onChange={(e) => setEmail(e.target.value)}
            className={field} placeholder="you@example.com" />
        </label>
        <label className="mt-4 block">
          <span className="mb-[6px] block text-[13px] font-bold text-site-navy">Password</span>
          <input id="blog-password" type="password" autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)}
            className={field} />
        </label>
        {shown && <p role="alert" className="mt-3 rounded-[12px] bg-red-50 px-3 py-2 text-[13px] font-semibold text-red-700">{shown}</p>}
        <button type="submit" disabled={busy || !email.trim() || !password}
          className="mt-5 inline-flex w-full items-center justify-center gap-2 rounded-full bg-site-cta py-[13px] text-[15px] font-bold text-white shadow-[0_10px_24px_rgba(242,106,33,.35)] disabled:opacity-60">
          {busy && <Loader2 className="h-4 w-4 animate-spin" />} Sign in
        </button>
        <p className="mt-4 text-center text-[12.5px] text-site-navy/55">Use the login the Skolar super admin gave you as a blog writer.</p>
      </form>
    </main>
  );
}

/* ------------------------------------------------------------------ writers (super admin) */
function Writers({ onFail, notify }: { onFail: (e: unknown) => void; notify: (m: string) => void }) {
  const blank = { full_name: "", email: "", password: "" };
  const [writers, setWriters] = useState<Writer[] | null>(null);
  const [form, setForm] = useState(blank);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const [added, setAdded] = useState<{ email: string; existing: boolean } | null>(null);

  const reload = useCallback(async () => {
    try { setWriters(await call<Writer[]>("/writers")); } catch (e) { onFail(e); }
  }, [onFail]);
  useEffect(() => { void reload(); }, [reload]);

  async function submit(e: FormEvent) {
    e.preventDefault();
    setBusy(true); setErr(""); setAdded(null);
    try {
      const w = await call<Writer & { existing_login: boolean }>("/writers", {
        method: "POST",
        body: JSON.stringify({ full_name: form.full_name.trim(), email: form.email.trim(), password: form.password }),
      });
      setAdded({ email: w.email, existing: w.existing_login });
      setForm(blank);
      notify("Writer added");
      await reload();
    } catch (e2) {
      if (e2 instanceof SignedOut) onFail(e2); else setErr(e2 instanceof Error ? e2.message : String(e2));
    } finally {
      setBusy(false);
    }
  }

  async function remove(w: Writer) {
    if (!window.confirm(`Remove ${w.full_name || w.email} as a blog writer? They can no longer open the editor. Their posts stay.`)) return;
    try { await call(`/writers/${w.user_id}`, { method: "DELETE" }); notify("Writer removed"); await reload(); }
    catch (e) { if (e instanceof SignedOut) onFail(e); else setErr(e instanceof Error ? e.message : String(e)); }
  }

  return (
    <div className="grid gap-5 lg:grid-cols-[minmax(0,1fr)_380px]">
      <section className={`${card} overflow-hidden`}>
        <div className="border-b border-site-navy/[.07] px-5 py-4">
          <h2 className="text-[15px] font-extrabold text-site-navy">Blog writers</h2>
          <p className="text-[12.5px] font-medium text-site-navy/60">These logins can open this editor and nothing else. Removing someone locks them out at once; their posts stay.</p>
        </div>
        {writers === null ? (
          <p className="flex items-center justify-center gap-2 px-5 py-14 text-site-navy/60"><Loader2 className="h-4 w-4 animate-spin" /> Loading writers…</p>
        ) : writers.length === 0 ? (
          <div className="px-5 py-14 text-center">
            <Users className="mx-auto h-8 w-8 text-site-navy/25" />
            <p className="mt-3 text-[15px] font-bold text-site-navy">No writers yet</p>
            <p className="mt-1 text-[13.5px] text-site-navy/60">Add the people who will write for the blog. Until then only you can.</p>
          </div>
        ) : (
          <ul className="divide-y divide-site-navy/[.06]">
            {writers.map((w) => (
              <li key={w.user_id} className="flex flex-wrap items-center gap-4 px-5 py-4">
                <div className="min-w-[200px] flex-1">
                  <p className="text-[15px] font-bold text-site-navy">{w.full_name || w.email}</p>
                  <p className="mt-0.5 flex flex-wrap items-center gap-x-2 text-[13px] text-site-navy/65">
                    <span className="inline-flex items-center gap-1"><Mail className="h-3.5 w-3.5" /> {w.email}</span>
                    <span aria-hidden>·</span>
                    <span>Added {when(w.created_at)}{w.added_by ? ` by ${w.added_by}` : ""}</span>
                  </p>
                </div>
                <span className="text-[13px] font-semibold tabular-nums text-site-navy/60">{w.posts} post{w.posts === 1 ? "" : "s"}</span>
                <button type="button" onClick={() => remove(w)} className="grid h-9 w-9 place-items-center rounded-full text-site-navy/50 hover:bg-red-50 hover:text-red-600" aria-label={`Remove ${w.full_name || w.email}`}><Trash2 className="h-4 w-4" /></button>
              </li>
            ))}
          </ul>
        )}
      </section>

      <form onSubmit={submit} className={`${card} h-fit space-y-4 p-5`}>
        <p className="text-[15px] font-extrabold text-site-navy">Add a writer</p>
        <label className="block"><span className={label}>Name</span>
          <input id="writer-name" value={form.full_name} onChange={(e) => setForm({ ...form, full_name: e.target.value })} className={field} placeholder="Asha Rao" maxLength={120} required /></label>
        <label className="block"><span className={label}>Email</span>
          <input id="writer-email" type="email" value={form.email} onChange={(e) => setForm({ ...form, email: e.target.value })} className={field} placeholder="asha@example.com" required /></label>
        <label className="block"><span className={label}>Password</span>
          <input id="writer-password" type="text" autoComplete="off" value={form.password} onChange={(e) => setForm({ ...form, password: e.target.value })} className={field} maxLength={128} />
          <span className="mt-1 block text-[12px] text-site-navy/55">For someone new to Skolar: at least 8 characters. Someone who already has a Skolar login keeps their own password, and this is ignored.</span></label>
        {err && <p className="rounded-[12px] bg-red-50 px-3 py-2 text-[13px] font-semibold text-red-700">{err}</p>}
        {added && (
          <p className="rounded-[12px] bg-site-green-tint px-3 py-2 text-[13px] font-semibold text-site-green">
            {added.existing
              ? `${added.email} already had a Skolar login. They sign in at skolarbot.com/blog-admin with their own password.`
              : `Login created for ${added.email}. Give them the password; they sign in at skolarbot.com/blog-admin.`}
          </p>
        )}
        <button type="submit" disabled={busy} className="inline-flex w-full items-center justify-center gap-1.5 rounded-full bg-site-navy py-2.5 text-[14px] font-bold text-white hover:bg-site-blue disabled:opacity-60">
          {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <UserPlus className="h-4 w-4" />} Add writer
        </button>
      </form>
    </div>
  );
}

/* ------------------------------------------------------------------ subscribers (super admin) */
function Subscribers({ onFail, notify }: { onFail: (e: unknown) => void; notify: (m: string) => void }) {
  const [rows, setRows] = useState<Subscriber[] | null>(null);
  const [err, setErr] = useState("");

  const reload = useCallback(async () => {
    try { setRows(await call<Subscriber[]>("/subscribers")); } catch (e) { onFail(e); }
  }, [onFail]);
  useEffect(() => { void reload(); }, [reload]);

  function exportCsv() {
    if (!rows?.length) return;
    const cell = (v: string) => `"${v.replace(/"/g, '""')}"`;
    const lines = ["Email,Subscribed on,Page", ...rows.map((r) => [r.email, r.created_at ?? "", r.source_path ?? ""].map(cell).join(","))];
    const url = URL.createObjectURL(new Blob(["\ufeff" + lines.join("\r\n")], { type: "text/csv;charset=utf-8" }));
    const a = document.createElement("a");
    a.href = url; a.download = `blog-subscribers-${new Date().toISOString().slice(0, 10)}.csv`; a.click();
    URL.revokeObjectURL(url);
  }

  async function remove(r: Subscriber) {
    if (!window.confirm(`Take ${r.email} off the subscriber list?`)) return;
    try { await call(`/subscribers/${r.id}`, { method: "DELETE" }); notify("Subscriber removed"); await reload(); }
    catch (e) { if (e instanceof SignedOut) onFail(e); else setErr(e instanceof Error ? e.message : String(e)); }
  }

  return (
    <section className={`${card} overflow-hidden`}>
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-site-navy/[.07] px-5 py-4">
        <div>
          <h2 className="text-[15px] font-extrabold text-site-navy">Subscribers <span className="ml-1 tabular-nums text-site-navy/50">{rows?.length ?? ""}</span></h2>
          <p className="text-[12.5px] font-medium text-site-navy/60">Emails left in the &ldquo;Stay updated&rdquo; box on the blog. Nothing is emailed to them automatically yet; export the list to send updates.</p>
        </div>
        <button type="button" onClick={exportCsv} disabled={!rows?.length} className={pill}><Download className="h-4 w-4" /> Export CSV</button>
      </div>
      {err && <p className="mx-5 mt-4 rounded-[12px] bg-red-50 px-3 py-2 text-[13px] font-semibold text-red-700">{err}</p>}
      {rows === null ? (
        <p className="flex items-center justify-center gap-2 px-5 py-14 text-site-navy/60"><Loader2 className="h-4 w-4 animate-spin" /> Loading subscribers…</p>
      ) : rows.length === 0 ? (
        <div className="px-5 py-14 text-center">
          <Mail className="mx-auto h-8 w-8 text-site-navy/25" />
          <p className="mt-3 text-[15px] font-bold text-site-navy">No subscribers yet</p>
          <p className="mt-1 text-[13.5px] text-site-navy/60">Readers subscribe from the box at the foot of skolarbot.com/blog.</p>
        </div>
      ) : (
        <ul className="divide-y divide-site-navy/[.06]">
          {rows.map((r) => (
            <li key={r.id} className="flex flex-wrap items-center gap-4 px-5 py-3.5">
              <div className="min-w-[220px] flex-1">
                <p className="text-[14.5px] font-bold text-site-navy">{r.email}</p>
                <p className="mt-0.5 text-[12.5px] text-site-navy/60">Subscribed {when(r.created_at)}{r.source_path ? ` on ${r.source_path}` : ""}</p>
              </div>
              <button type="button" onClick={() => remove(r)} className="grid h-9 w-9 place-items-center rounded-full text-site-navy/50 hover:bg-red-50 hover:text-red-600" aria-label={`Remove ${r.email}`}><Trash2 className="h-4 w-4" /></button>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
