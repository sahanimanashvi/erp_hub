"use client";

/**
 * Setup → Document Templates (master spec §23–26, §50–51).
 *
 * The screen the spec calls a major requirement: "the school must NOT need a
 * developer to change certificate layouts". It replaces a Certificate Templates
 * page that kept its wording in a settings document with its own `{placeholder}`
 * syntax and had nothing to do with the certificates the school actually issued.
 *
 * A school edits a layout like a word processor (Principal BUG-122): type,
 * bold, align, add the logo, and add a field such as "Student's name" from a
 * button, with the live preview beside it. The HTML with its {{fields}}, which
 * is what is saved and what the server renders, is shown only in Advanced
 * (code), for developers (components/TemplateEditor.tsx).
 *
 * Here, a template is a real record with real versions. Saving edits the current
 * version while it has issued nothing and writes the next one once it has, so a
 * certificate already signed keeps the layout it was signed with (§26). The
 * preview renders through the server's own renderer against sample data — never a
 * real child — so what is shown is what will print.
 */

import { useEffect, useMemo, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  AlertTriangle, Braces, FileText, History, Loader2, PencilLine, Plus, Save, Star, Trash2,
} from "lucide-react";
import {
  api,
  type DocumentTemplate,
  type DocumentVersion,
  type DocumentVersionInput,
} from "@skolar/api";
import { Card, PageHeader } from "@principal/components/ui";
import { useSchools } from "@principal/lib/schools";
import { VisualTemplateEditor } from "@principal/components/TemplateEditor";

const inp =
  "w-full rounded-xl border border-slate-200 px-3.5 py-2.5 text-sm text-ink-800 outline-none placeholder:text-slate-400 focus:border-brand-500 focus:ring-2 focus:ring-brand-100";
const mono = `${inp} font-mono text-xs leading-relaxed`;

const PAGE_SIZES = ["A4", "A5", "Letter", "Legal"] as const;

/** The parts of a layout, by what a school calls them (Principal BUG-122). */
const PARTS = [
  { key: "body", label: "Main text" },
  { key: "header", label: "Header" },
  { key: "footer", label: "Footer" },
  { key: "paper", label: "Page setup" },
] as const;

/** The value, once it has stopped changing for `ms`: the preview re-renders
 *  when typing pauses, not on every key. */
function useSettled<T>(value: T, ms = 400): T {
  const [settled, setSettled] = useState(value);
  useEffect(() => {
    const t = setTimeout(() => setSettled(value), ms);
    return () => clearTimeout(t);
  }, [value, ms]);
  return settled;
}

export default function DocumentTemplatesPage() {
  const { active } = useSchools();
  const qc = useQueryClient();
  const [docType, setDocType] = useState("bonafide");
  const [templateId, setTemplateId] = useState<string | null>(null);
  const [draft, setDraft] = useState<DocumentVersionInput | null>(null);
  const [tab, setTab] = useState<"body" | "header" | "footer" | "paper">("body");
  const [error, setError] = useState("");
  const [saved, setSaved] = useState("");
  const [creating, setCreating] = useState(false);
  // The code view is for developers (Principal BUG-122): a school edits the
  // layout in the visual editor, and only opens the HTML when it asks to.
  const [advanced, setAdvanced] = useState(false);

  const typesQ = useQuery({ queryKey: ["document-types"], queryFn: () => api.documentTypes() });
  const templatesQ = useQuery({
    queryKey: ["document-templates", docType],
    queryFn: () => api.documentTemplates(docType),
  });
  const variablesQ = useQuery({
    queryKey: ["document-variables", docType],
    queryFn: () => api.documentVariables(docType),
  });
  const versionsQ = useQuery({
    queryKey: ["document-versions", templateId],
    queryFn: () => api.documentVersions(templateId as string),
    enabled: !!templateId,
  });

  const templates = templatesQ.data ?? [];
  const selected = templates.find((t) => t.id === templateId) ?? null;
  const latest: DocumentVersion | null = versionsQ.data?.[0] ?? null;

  // Pick the school's default template for this type when the type changes, so
  // the screen opens on the one that would actually be issued.
  useEffect(() => {
    if (templatesQ.isLoading) return;
    const preferred = templates.find((t) => t.is_default) ?? templates[0] ?? null;
    setTemplateId(preferred?.id ?? null);
    setDraft(null);
  }, [docType, templatesQ.isLoading, templates.length]);

  // Load the saved layout into the editor once the versions arrive.
  useEffect(() => {
    if (!latest || draft) return;
    setDraft({
      page_size: latest.page_size, orientation: latest.orientation, margins: latest.margins,
      header: latest.header, body: latest.body, footer: latest.footer,
      watermark: latest.watermark, styles: latest.styles, notes: null,
    });
  }, [latest, draft]);

  // Rendered beside the editor as the school types, once typing pauses.
  const settledDraft = useSettled(draft);
  const previewQ = useQuery({
    queryKey: ["document-preview", docType, settledDraft],
    queryFn: () => api.previewDocument({ doc_type: docType, ...(settledDraft ?? {}) }),
    // Debounced by react-query's own staleness plus the editor's own rhythm: the
    // render is cheap server-side and this is the only way the person editing sees
    // their {{#each}} actually repeat.
    enabled: !!settledDraft,
    placeholderData: (prev) => prev,
  });

  const create = useMutation({
    mutationFn: api.createDocumentTemplate,
    onSuccess: async (t) => {
      setCreating(false);
      setError("");
      setTemplateId(t.id);
      setDraft(null);
      await qc.invalidateQueries({ queryKey: ["document-templates", docType] });
    },
    onError: (e) => setError(e instanceof Error ? e.message : "Could not create that template."),
  });

  const saveVersion = useMutation({
    mutationFn: (body: DocumentVersionInput) => api.saveDocumentVersion(templateId as string, body),
    onSuccess: async (v) => {
      setError("");
      // A new version has issued nothing yet: what counts is the one it replaced.
      setSaved(
        v.issued_count || latest?.issued_count
          ? `Saved as version ${v.version}. Documents already issued keep the layout they were issued with.`
          : `Saved as version ${v.version}.`,
      );
      await qc.invalidateQueries({ queryKey: ["document-versions", templateId] });
      await qc.invalidateQueries({ queryKey: ["document-templates", docType] });
    },
    onError: (e) => setError(e instanceof Error ? e.message : "Could not save the layout."),
  });

  const makeDefault = useMutation({
    mutationFn: (t: DocumentTemplate) =>
      api.updateDocumentTemplate(t.id, {
        doc_type: t.doc_type, name: t.name, description: t.description, is_default: true,
      }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ["document-templates", docType] }),
    onError: (e) => setError(e instanceof Error ? e.message : "Could not change the default."),
  });

  const removeTemplate = useMutation({
    mutationFn: (id: string) => api.deleteDocumentTemplate(id),
    onSuccess: async (r) => {
      setSaved(r.message);
      setTemplateId(null);
      setDraft(null);
      await qc.invalidateQueries({ queryKey: ["document-templates", docType] });
    },
    onError: (e) => setError(e instanceof Error ? e.message : "Could not remove that template."),
  });

  const types = typesQ.data?.types ?? [];
  const typeLabel = types.find((t) => t.key === docType)?.label ?? docType;
  const preview = previewQ.data;

  const problems = useMemo(() => {
    if (!preview) return [];
    const out: string[] = [];
    if (preview.unknown.length) {
      out.push(
        `Not a variable this document has: ${preview.unknown.slice(0, 4).join(", ")}${
          preview.unknown.length > 4 ? "…" : ""
        }. Add fields with Insert field instead of typing them.`,
      );
    }
    if (preview.missing.length) {
      out.push(
        `Nothing to fill in for: ${preview.missing.slice(0, 4).join(", ")}${
          preview.missing.length > 4 ? "…" : ""
        }. Check the spelling.`,
      );
    }
    if (preview.stray.length) {
      out.push(
        `Unclosed block: ${preview.stray.slice(0, 3).join(", ")}. Every {{#if}} needs a {{/if}} and every {{#each}} a {{/each}}.`,
      );
    }
    return out;
  }, [preview]);

  const setDraftField = <K extends keyof DocumentVersionInput>(k: K, v: DocumentVersionInput[K]) =>
    setDraft((d) => ({ ...(d ?? {}), [k]: v }));

  function insertVariable(path: string) {
    const token = `{{${path}}}`;
    const field = tab === "header" ? "header" : tab === "footer" ? "footer" : "body";
    setDraftField(field, `${(draft?.[field] ?? "") as string}${token}`);
  }

  return (
    <>
      <PageHeader
        title="Document Templates"
        action={
          <button
            data-feedback="off"
            onClick={() => { setCreating(true); setError(""); setSaved(""); }}
            className="inline-flex h-11 items-center gap-2 rounded-xl bg-gradient-to-r from-accent-400 to-accent-500 px-5 text-sm font-semibold text-white transition hover:brightness-95"
          >
            <Plus className="h-4 w-4" /> New template
          </button>
        }
      />

      {error && (
        <div className="mb-4 rounded-xl border border-red-100 bg-red-50 px-4 py-3 text-sm font-medium text-red-700" role="alert">{error}</div>
      )}
      {saved && !error && (
        <div className="mb-4 rounded-xl border border-emerald-100 bg-emerald-50 px-4 py-3 text-sm font-medium text-emerald-700">{saved}</div>
      )}

      {/* Which document, and its templates as tiles across the top, so the
          editor and the preview beside it get the page's width (BUG-122). */}
      <div className="space-y-4">
        <Card>
          <div className="flex flex-wrap items-end gap-4">
            <div className="w-full sm:w-64">
              <label className="mb-1.5 block text-xs font-medium text-slate-500">Document</label>
              <select value={docType} onChange={(e) => { setDocType(e.target.value); setSaved(""); setError(""); }} className={inp}>
                {types.map((t) => <option key={t.key} value={t.key}>{t.label}</option>)}
              </select>
            </div>
            {selected && (
              <div className="ml-auto flex flex-wrap items-center gap-2">
                {!selected.is_default && (
                  <button
                    onClick={() => makeDefault.mutate(selected)}
                    className="inline-flex h-10 items-center gap-1.5 rounded-xl border border-slate-200 px-3.5 text-xs font-semibold text-slate-700 transition hover:bg-slate-50"
                  >
                    <Star className="h-3.5 w-3.5" /> Use this one when issuing
                  </button>
                )}
                <button
                  onClick={() => removeTemplate.mutate(selected.id)}
                  className="inline-flex h-10 items-center justify-center gap-1.5 rounded-xl border border-slate-200 px-3.5 text-xs font-semibold text-slate-500 transition hover:border-red-200 hover:bg-red-50 hover:text-red-600"
                  // Deleting is refused once documents exist — they have to stay
                  // reprintable — and the API switches it off instead.
                  title="Switches it off if documents were issued from it."
                >
                  <Trash2 className="h-3.5 w-3.5" /> Remove
                </button>
              </div>
            )}
          </div>

          <p className="mt-5 text-xs font-semibold uppercase tracking-wide text-slate-400">Templates</p>
          {templatesQ.isLoading && <p className="mt-2 text-sm text-slate-400">Loading…</p>}
          {!templatesQ.isLoading && templates.length === 0 && (
            <p className="mt-2 text-sm text-slate-500">
              None yet. New template starts from the built-in {typeLabel.toLowerCase()}, which is
              what is issued until you make one.
            </p>
          )}
          <div className="mt-2 grid gap-2 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4" data-testid="template-tiles">
            {templates.map((t) => (
              <button
                key={t.id}
                data-feedback="off"
                onClick={() => { setTemplateId(t.id); setDraft(null); setSaved(""); }}
                aria-pressed={t.id === templateId}
                className={`flex min-w-0 items-start gap-3 rounded-xl border px-3.5 py-3 text-left transition ${
                  t.id === templateId ? "border-brand-300 bg-brand-50 ring-2 ring-brand-100" : "border-slate-200 bg-white hover:border-brand-200 hover:bg-slate-50"
                }`}
              >
                <span className={`grid h-9 w-9 shrink-0 place-items-center rounded-lg ${t.id === templateId ? "bg-white text-brand-600" : "bg-slate-100 text-slate-500"}`}>
                  <FileText className="h-4 w-4" />
                </span>
                <span className="min-w-0 flex-1">
                  <span className={`block truncate text-sm ${t.id === templateId ? "font-semibold text-brand-700" : "font-medium text-ink-800"}`}>{t.name}</span>
                  <span className="mt-0.5 flex flex-wrap items-center gap-1.5 text-[11px] text-slate-500">
                    Version {t.current_version} · {t.versions} saved
                    {t.is_default && (
                      <span className="inline-flex items-center gap-1 rounded-full bg-amber-50 px-1.5 py-0.5 font-semibold text-amber-800">
                        <Star className="h-3 w-3 fill-amber-400 text-amber-400" /> Used when issuing
                      </span>
                    )}
                  </span>
                </span>
              </button>
            ))}
          </div>
        </Card>

        {/* The editor, and the live preview beside it */}
        <div className="min-w-0 space-y-4">
          {!selected && !templatesQ.isLoading && (
            <Card className="text-sm text-slate-500">
              Pick a template on the left, or create one. Until a school makes its own,
              {" "}{typeLabel.toLowerCase()} documents are issued from the built-in layout.
            </Card>
          )}

          {selected && (
            <Card>
              <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-100 pb-3">
                {/* Which part of the page is being edited */}
                <div className="inline-flex rounded-xl bg-slate-100 p-1" role="tablist" aria-label="Part of the document">
                  {PARTS.map((p) => (
                    <button
                      key={p.key}
                      role="tab"
                      aria-selected={tab === p.key}
                      data-feedback="off"
                      onClick={() => setTab(p.key)}
                      className={`rounded-lg px-3.5 py-1.5 text-sm font-medium transition ${
                        tab === p.key ? "bg-white text-brand-700 shadow-sm" : "text-ink-700 hover:text-ink-900"
                      }`}
                    >
                      {p.label}
                    </button>
                  ))}
                </div>
                <div className="flex items-center gap-2">
                  <button
                    data-feedback="off"
                    data-testid="toggle-advanced"
                    onClick={() => setAdvanced((a) => !a)}
                    aria-pressed={advanced}
                    title={advanced ? "Back to the visual editor" : "For developers: edit the HTML and its {{fields}} directly"}
                    className={`inline-flex h-10 items-center gap-2 rounded-xl border px-3.5 text-sm font-medium transition ${
                      advanced ? "border-brand-200 bg-brand-50 text-brand-700" : "border-slate-200 bg-white text-slate-600 hover:bg-slate-50"
                    }`}
                  >
                    {advanced ? <PencilLine className="h-4 w-4" /> : <Braces className="h-4 w-4" />}
                    {advanced ? "Visual editor" : "Advanced (code)"}
                  </button>
                  <button
                    onClick={() => draft && saveVersion.mutate(draft)}
                    disabled={!draft || saveVersion.isPending}
                    className="inline-flex h-10 items-center gap-2 rounded-xl bg-gradient-to-r from-accent-400 to-accent-500 px-4 text-sm font-semibold text-white transition hover:brightness-95 disabled:opacity-60"
                  >
                    {saveVersion.isPending ? <Loader2 className="h-4 w-4 animate-spin" /> : <Save className="h-4 w-4" />}
                    Save
                  </button>
                </div>
              </div>

              {latest && latest.issued_count > 0 && (
                <p className="mt-3 flex items-start gap-2 rounded-xl border border-amber-100 bg-amber-50 px-3.5 py-2.5 text-xs text-amber-800">
                  <History className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                  {latest.issued_count} document(s) were issued from version {latest.version}.
                  Saving makes version {latest.version + 1} — those documents keep the layout
                  they were issued with.
                </p>
              )}

              <div className="mt-4 grid gap-4 xl:grid-cols-2" data-testid="editor-and-preview">
                {/* Left: what is being edited */}
                <div className="min-w-0">
                  {tab === "paper" ? (
                    <div className="grid gap-4 sm:grid-cols-2">
                      <div>
                        <label className="mb-1.5 block text-xs font-medium text-slate-500">Paper</label>
                        <select value={draft?.page_size ?? "A4"} onChange={(e) => setDraftField("page_size", e.target.value as DocumentVersion["page_size"])} className={inp}>
                          {PAGE_SIZES.map((p) => <option key={p}>{p}</option>)}
                        </select>
                      </div>
                      <div>
                        <label className="mb-1.5 block text-xs font-medium text-slate-500">Orientation</label>
                        <select value={draft?.orientation ?? "portrait"} onChange={(e) => setDraftField("orientation", e.target.value as "portrait" | "landscape")} className={inp}>
                          <option value="portrait">Portrait</option>
                          <option value="landscape">Landscape</option>
                        </select>
                      </div>
                      <div className="sm:col-span-2">
                        <label className="mb-1.5 block text-xs font-medium text-slate-500">Watermark</label>
                        <input value={draft?.watermark ?? ""} onChange={(e) => setDraftField("watermark", e.target.value.slice(0, 64))} placeholder="e.g. DUPLICATE" className={inp} />
                      </div>
                      {(["top", "right", "bottom", "left"] as const).map((side) => (
                        <div key={side}>
                          <label className="mb-1.5 block text-xs font-medium capitalize text-slate-500">{side} margin (mm)</label>
                          <input
                            type="number" min={0} max={60}
                            value={draft?.margins?.[side] ?? 20}
                            onChange={(e) => setDraftField("margins", {
                              ...(draft?.margins ?? {}), [side]: Number(e.target.value) || 0,
                            })}
                            className={inp}
                          />
                        </div>
                      ))}
                      {/* CSS is a developer's tool: Advanced only. */}
                      {advanced && (
                        <div className="sm:col-span-2">
                          <label className="mb-1.5 block text-xs font-medium text-slate-500">Extra styles (CSS)</label>
                          <textarea rows={4} value={draft?.styles ?? ""} onChange={(e) => setDraftField("styles", e.target.value)} className={mono} />
                        </div>
                      )}
                    </div>
                  ) : advanced ? (
                    <div className="space-y-3">
                      <textarea
                        rows={tab === "body" ? 18 : 8}
                        value={(draft?.[tab] as string) ?? ""}
                        onChange={(e) => setDraftField(tab, e.target.value)}
                        placeholder={`The ${tab}. Use {{student.name}} for a value, {{#if x}}…{{/if}} to show something only when it is there, {{#each invoice.items}}…{{/each}} for a table.`}
                        className={mono}
                        spellCheck={false}
                        data-testid="code-editor"
                      />
                      <div className="rounded-xl border border-slate-100 p-3">
                        <p className="mb-1 text-xs font-bold text-ink-900">Variables</p>
                        <p className="mb-2 text-xs text-slate-500">
                          Click to add one at the end of this part. Only these are filled in on a real document.
                        </p>
                        <div className="grid max-h-60 gap-1 overflow-y-auto sm:grid-cols-2">
                          {(variablesQ.data?.variables ?? []).map((v) => (
                            <button
                              key={v.path}
                              data-feedback="off"
                              onClick={() => insertVariable(v.path)}
                              className="w-full rounded-lg px-2.5 py-1.5 text-left transition hover:bg-slate-50"
                              title={v.example}
                            >
                              <span className="block font-mono text-[11px] text-brand-700">{`{{${v.path}}}`}</span>
                              <span className="block text-xs text-slate-500">
                                {v.label}{v.repeated && " — repeat with #each"}
                              </span>
                            </button>
                          ))}
                        </div>
                      </div>
                    </div>
                  ) : (
                    <VisualTemplateEditor
                      key={`${templateId}:${tab}`}
                      value={(draft?.[tab] as string) ?? ""}
                      onChange={(html) => setDraftField(tab, html)}
                      variables={variablesQ.data?.variables ?? []}
                      minHeight={tab === "body" ? 460 : 180}
                      placeholder={tab === "body" ? "Type the certificate here. Use Insert field for the student's name, date of birth, class…" : `Type the ${tab} here.`}
                      onAdvanced={() => setAdvanced(true)}
                    />
                  )}

                  {problems.length > 0 && (
                    <ul className="mt-3 space-y-1.5">
                      {problems.map((p) => (
                        <li key={p} className="flex items-start gap-2 rounded-xl border border-amber-100 bg-amber-50 px-3.5 py-2 text-xs text-amber-800">
                          <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" /> {p}
                        </li>
                      ))}
                    </ul>
                  )}
                </div>

                {/* Right: the document as it will print, beside the editor */}
                <div className="min-w-0 xl:sticky xl:top-20 xl:self-start">
                  <p className="mb-2 flex items-center gap-2 text-sm font-bold text-ink-900">
                    <FileText className="h-4 w-4 text-brand-600" /> Live preview
                    <span className="font-normal text-slate-400">sample details, not a real student</span>
                    {previewQ.isFetching && <Loader2 className="h-3.5 w-3.5 animate-spin text-slate-400" />}
                  </p>
                  {previewQ.isLoading && !preview && (
                    <p className="flex items-center gap-2 rounded-xl border border-slate-200 py-8 pl-4 text-sm text-slate-400">
                      <Loader2 className="h-4 w-4 animate-spin" /> Rendering…
                    </p>
                  )}
                  {previewQ.isError && (
                    <p className="py-8 text-sm text-red-600">Could not render the preview.</p>
                  )}
                  {preview && (
                    // Sandboxed: the preview is the school's own markup, and it is
                    // rendered without scripts so an editor cannot run anything in
                    // the admin's session.
                    <iframe
                      title="Document preview"
                      sandbox=""
                      srcDoc={preview.html}
                      data-testid="live-preview"
                      className="h-[760px] w-full rounded-xl border border-slate-200 bg-white"
                    />
                  )}
                </div>
              </div>
            </Card>
          )}
        </div>
      </div>

      {creating && (
        <NewTemplateModal
          typeLabel={typeLabel}
          docType={docType}
          busy={create.isPending}
          onClose={() => setCreating(false)}
          onCreate={(body) => create.mutate(body)}
        />
      )}
    </>
  );
}

function NewTemplateModal({
  typeLabel, docType, busy, onClose, onCreate,
}: {
  typeLabel: string;
  docType: string;
  busy: boolean;
  onClose: () => void;
  onCreate: (body: Parameters<typeof api.createDocumentTemplate>[0]) => void;
}) {
  const [name, setName] = useState(`${typeLabel} — our layout`);
  const [fromDefault, setFromDefault] = useState(true);
  const [error, setError] = useState("");

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4" role="dialog" aria-modal="true">
      <div className="absolute inset-0 bg-slate-900/50 backdrop-blur-sm" onClick={onClose} />
      <form
        onSubmit={(e) => {
          e.preventDefault();
          if (!name.trim()) return setError("Give the template a name.");
          onCreate({ doc_type: docType, name: name.trim(), start_from_default: fromDefault });
        }}
        className="relative z-10 w-full max-w-md overflow-hidden rounded-2xl bg-white shadow-2xl"
      >
        <div className="border-b border-slate-100 px-6 py-5">
          <h2 className="text-lg font-bold text-ink-900">New {typeLabel.toLowerCase()} template</h2>
        </div>
        <div className="space-y-4 px-6 py-5">
          <div>
            <label className="mb-1.5 block text-xs font-medium text-slate-500">Name</label>
            <input autoFocus value={name} onChange={(e) => { setName(e.target.value); setError(""); }} className={inp} />
          </div>
          <label className="flex cursor-pointer items-start gap-2 text-sm text-slate-700">
            <input
              type="checkbox" checked={fromDefault}
              onChange={(e) => setFromDefault(e.target.checked)}
              className="mt-0.5 h-4 w-4 rounded border-slate-300 text-brand-600 focus:ring-brand-200"
            />
            <span>
              Start from the built-in layout
              <span className="block text-xs text-slate-400">
                Recommended — it is a working {typeLabel.toLowerCase()} you can reword, rather than
                an empty page.
              </span>
            </span>
          </label>
          {error && <p className="text-sm font-medium text-red-600">{error}</p>}
        </div>
        <div className="flex items-center justify-end gap-3 border-t border-slate-100 px-6 py-4">
          <button type="button" onClick={onClose} className="h-11 rounded-xl border border-slate-200 bg-white px-5 text-sm font-semibold text-slate-700 transition hover:bg-slate-50">Cancel</button>
          <button type="submit" disabled={busy} className="inline-flex h-11 items-center gap-2 rounded-xl bg-gradient-to-r from-accent-400 to-accent-500 px-5 text-sm font-semibold text-white transition hover:brightness-95 disabled:opacity-60">
            {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <Plus className="h-4 w-4" />} Create
          </button>
        </div>
      </form>
    </div>
  );
}
