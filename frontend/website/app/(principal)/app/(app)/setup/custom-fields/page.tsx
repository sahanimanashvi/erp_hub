"use client";

/**
 * Setup → Custom Fields (master spec §5).
 *
 * This screen used to keep its field list in one settings document: a school
 * could add "Aadhaar No", see it in this table, and the student form would never
 * hear about it. The spec's word for that is a field that is "configurable but
 * hard-coded elsewhere", and it is on the forbidden list in §1.
 *
 * It now reads and writes the real engine (`/api/erp/custom-fields`), whose
 * definitions the Add Student and Add Staff forms render and the API validates —
 * so a field added here is collected, validated, stored, read back and exported.
 *
 * Only Student and Staff are offered for a new field. The engine also accepts
 * "admission" and "guardian", but no form renders those and no save validates
 * them (people.py's custom_bag is only called for student and staff), so a
 * field made for either would be collected nowhere. Any that already exist stay
 * listed, marked as not on a form, rather than vanishing from this page.
 */

import { useMemo, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Pencil, Plus, Save, Trash2, X } from "lucide-react";
import { api, type CustomField, type CustomFieldEntity, type CustomFieldType } from "@skolar/api";
import { Card, PageHeader, StatCard, StatsBar } from "@principal/components/ui";
import { useSchools } from "@principal/lib/schools";

const inp =
  "w-full rounded-xl border border-slate-200 px-3.5 py-2.5 text-sm text-ink-800 outline-none placeholder:text-slate-400 focus:border-brand-500 focus:ring-2 focus:ring-brand-100";

const ENTITIES: { key: CustomFieldEntity; label: string }[] = [
  { key: "student", label: "Student" },
  { key: "staff", label: "Staff" },
  { key: "admission", label: "Admission" },
  { key: "guardian", label: "Parent" },
];

// The entities some form actually collects: Student on Start Admission, Staff on
// Add Employee / Add Teacher. The only ones a new field may be created for.
const ON_A_FORM: CustomFieldEntity[] = ["student", "staff"];
const isOnAForm = (entity: CustomFieldEntity) => ON_A_FORM.includes(entity);

// Every type the engine supports (§5 lists all fourteen). The label is what a
// school reads; the key is what the API stores.
const TYPES: { key: CustomFieldType; label: string }[] = [
  { key: "text", label: "Text" },
  { key: "textarea", label: "Long text" },
  { key: "number", label: "Whole number" },
  { key: "decimal", label: "Decimal" },
  { key: "date", label: "Date" },
  { key: "datetime", label: "Date and time" },
  { key: "boolean", label: "Yes / no" },
  { key: "select", label: "Choose one" },
  { key: "multiselect", label: "Choose several" },
  { key: "email", label: "Email" },
  { key: "phone", label: "Phone" },
  { key: "url", label: "Web address" },
  { key: "file", label: "File upload" },
  { key: "image", label: "Image upload" },
];
const CHOICE_TYPES: CustomFieldType[] = ["select", "multiselect"];

const entityStyles: Record<CustomFieldEntity, string> = {
  student: "bg-brand-50 text-brand-700",
  staff: "bg-brand-50 text-brand-700",
  admission: "bg-amber-50 text-amber-700",
  guardian: "bg-emerald-50 text-emerald-700",
};

const labelOfEntity = (key: string) => ENTITIES.find((e) => e.key === key)?.label ?? key;
const labelOfType = (key: string) => TYPES.find((t) => t.key === key)?.label ?? key;

/** "Mother tongue" → "mother_tongue": the stable key the answers are filed under. */
function keyFromLabel(label: string): string {
  const slug = label
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "")
    .slice(0, 40);
  return /^[a-z]/.test(slug) ? slug : `f_${slug}`.slice(0, 40);
}

export default function CustomFieldsPage() {
  const { active } = useSchools();
  const qc = useQueryClient();
  const [tab, setTab] = useState<"all" | CustomFieldEntity>("all");
  const [modal, setModal] = useState(false);
  // The field being edited (BUG-339).
  const [editing, setEditing] = useState<CustomField | null>(null);
  const [error, setError] = useState("");

  const fields = useQuery({
    queryKey: ["custom-fields", "all"],
    // Inactive fields are shown too: a field switched off by mistake has to be
    // findable to switch back on, and its answers are still on the records.
    queryFn: () => api.customFields(undefined, true),
  });

  const invalidate = () => qc.invalidateQueries({ queryKey: ["custom-fields"] });
  const onError = (e: unknown) => setError(e instanceof Error ? e.message : "Could not save");

  const create = useMutation({
    mutationFn: api.createCustomField,
    onSuccess: () => { setModal(false); setError(""); void invalidate(); },
    onError,
  });
  const update = useMutation({
    mutationFn: ({ id, body }: { id: string; body: Partial<CustomField> }) =>
      api.updateCustomField(id, body),
    onSuccess: () => { setError(""); setEditing(null); void invalidate(); },
    onError,
  });
  const remove = useMutation({
    mutationFn: (id: string) => api.deleteCustomField(id),
    onSuccess: () => { setError(""); void invalidate(); },
    onError,
  });

  const rows = fields.data ?? [];
  // Tabs for the entities a field can be made for, plus any other entity that
  // already has definitions, so an old Admission or Parent field stays findable.
  const tabs = useMemo(
    () => ENTITIES.filter((e) => isOnAForm(e.key) || rows.some((f) => f.entity === e.key)),
    [rows],
  );
  const visible = useMemo(
    () => rows.filter((f) => tab === "all" || f.entity === tab),
    [rows, tab],
  );

  const stats = [
    // Switched-off fields are not counted as fields in use (BUG-342).
    { label: "Active fields", value: rows.filter((f) => f.active).length },
    { label: "Switched off", value: rows.filter((f) => !f.active).length },
    { label: "Required", value: rows.filter((f) => f.required).length },
    { label: "Student fields", value: rows.filter((f) => f.entity === "student").length },
    { label: "Staff fields", value: rows.filter((f) => f.entity === "staff").length },
  ];

  return (
    <>
      <PageHeader title="Custom Fields" />

      {/* KPIs, with the page's actions beside them */}
      <StatsBar
        actions={
          <button
            data-feedback="off"
            onClick={() => { setError(""); setEditing(null); setModal(true); }}
            className="inline-flex h-11 items-center gap-2 rounded-xl bg-gradient-to-r from-accent-400 to-accent-500 px-5 text-sm font-semibold text-white transition hover:brightness-95"
          >
            <Plus className="h-4 w-4" /> Add field
          </button>
        }
      >
        {stats.map((s) => <StatCard key={s.label} label={s.label} value={s.value} />)}
      </StatsBar>

      {error && (
        <div className="mt-4 rounded-xl border border-red-100 bg-red-50 px-4 py-3 text-sm font-medium text-red-700">
          {error}
        </div>
      )}

      <div className="mt-6 flex flex-wrap gap-2">
        {([{ key: "all", label: "All" }, ...tabs] as { key: "all" | CustomFieldEntity; label: string }[]).map((t) => (
          <button
            key={t.key}
            data-feedback="off"
            onClick={() => setTab(t.key)}
            className={`rounded-xl px-4 py-2 text-sm font-medium transition ${tab === t.key ? "bg-gradient-to-r from-accent-400 to-accent-500 text-white" : "bg-white text-ink-700 hover:bg-slate-100"}`}
          >
            {t.label}
          </button>
        ))}
      </div>

      <Card className="mt-4">
        <div className="overflow-x-auto">
          <table className="w-full min-w-[860px] text-sm">
            <thead>
              <tr className="border-b border-slate-100 text-left text-xs uppercase tracking-wide text-slate-400">
                <th className="py-3 pr-3 font-medium">Field label</th>
                <th className="py-3 pr-3 font-medium">Stored as</th>
                <th className="py-3 pr-3 font-medium">Applies to</th>
                <th className="py-3 pr-3 font-medium">Type</th>
                <th className="py-3 pr-3 font-medium">Required</th>
                <th className="py-3 pr-3 font-medium">Status</th>
                <th className="py-3 pr-1 text-right font-medium">Actions</th>
              </tr>
            </thead>
            <tbody>
              {fields.isLoading && (
                <tr><td colSpan={7} className="py-10 text-center text-sm text-slate-400">Loading…</td></tr>
              )}
              {fields.isError && (
                <tr>
                  <td colSpan={7} className="py-10 text-center text-sm text-red-600">
                    Could not load the field list. Reload the page to try again.
                  </td>
                </tr>
              )}
              {visible.map((f) => (
                <tr key={f.id} className="border-b border-slate-50 last:border-0 hover:bg-slate-50/60">
                  <td className="py-3.5 pr-3 font-medium text-ink-800">
                    {f.label}
                    {f.help_text && <p className="text-xs font-normal text-slate-400">{f.help_text}</p>}
                  </td>
                  {/* Shown because it is what an export column is headed with and
                      what a document template refers to — and because it cannot
                      be renamed once answers exist. */}
                  <td className="py-3.5 pr-3 font-mono text-xs text-slate-500">{f.field_key}</td>
                  <td className="py-3.5 pr-3">
                    <span className={`inline-flex rounded-full px-2.5 py-0.5 text-xs font-medium ${entityStyles[f.entity]}`}>
                      {labelOfEntity(f.entity)}
                    </span>
                    {!isOnAForm(f.entity) && (
                      <p className="mt-1 text-xs text-amber-700">Not shown on any form yet</p>
                    )}
                  </td>
                  <td className="py-3.5 pr-3 text-ink-700">
                    {labelOfType(f.data_type)}
                    {CHOICE_TYPES.includes(f.data_type) && f.options.length > 0 && (
                      <p className="text-xs text-slate-400">{f.options.map((o) => o.label).join(", ")}</p>
                    )}
                  </td>
                  <td className="py-3.5 pr-3">
                    <button
                      data-feedback="off"
                      onClick={() => update.mutate({ id: f.id, body: { required: !f.required } })}
                      role="switch"
                      aria-checked={f.required}
                      className={`relative inline-flex h-6 w-11 items-center rounded-full transition ${f.required ? "bg-brand-600" : "bg-slate-200"}`}
                      title={f.required ? "Required — click to make optional" : "Optional — click to make required"}
                    >
                      <span className={`inline-block h-5 w-5 transform rounded-full bg-white shadow transition ${f.required ? "translate-x-5" : "translate-x-0.5"}`} />
                    </button>
                  </td>
                  <td className="py-3.5 pr-3">
                    {/* A switch, like Required, so it reads as something that changes on click (BUG-341). */}
                    <button
                      data-feedback="off"
                      onClick={() => update.mutate({ id: f.id, body: { active: !f.active } })}
                      role="switch"
                      aria-checked={f.active}
                      className="inline-flex items-center gap-2 text-xs font-medium text-slate-600"
                      title={
                        !isOnAForm(f.entity)
                          ? (f.active ? "Active, but no form shows this yet — click to switch off" : "Switched off — click to switch on")
                          : (f.active ? "On the form — click to switch off" : "Switched off — click to switch on")
                      }
                    >
                      <span className={`relative inline-flex h-6 w-11 items-center rounded-full transition ${f.active ? "bg-emerald-500" : "bg-slate-200"}`}>
                        <span className={`inline-block h-5 w-5 transform rounded-full bg-white shadow transition ${f.active ? "translate-x-5" : "translate-x-0.5"}`} />
                      </span>
                      {f.active ? "On" : "Off"}
                    </button>
                  </td>
                  <td className="py-3.5 pr-1">
                    <div className="flex items-center justify-end gap-1">
                      <button
                        data-feedback="off"
                        onClick={() => { setError(""); setEditing(f); setModal(true); }}
                        className="grid h-8 w-8 place-items-center rounded-lg text-slate-400 transition hover:bg-slate-100 hover:text-ink-800"
                        title="Edit the label, help text, type or choices"
                        aria-label={`Edit ${f.label}`}
                      >
                        <Pencil className="h-4 w-4" />
                      </button>
                      <button
                        data-feedback="off"
                        onClick={() => remove.mutate(f.id)}
                        className="grid h-8 w-8 place-items-center rounded-lg text-slate-400 transition hover:bg-red-50 hover:text-red-600"
                        // Switching off rather than deleting is what the API does
                        // when answers exist, and the title says so rather than
                        // letting the outcome surprise anybody.
                        title="Switch off. Answers already collected are kept."
                      >
                        <Trash2 className="h-4 w-4" />
                      </button>
                    </div>
                  </td>
                </tr>
              ))}
              {!fields.isLoading && !fields.isError && visible.length === 0 && (
                <tr>
                  <td colSpan={7} className="py-10 text-center text-sm text-slate-400">
                    No custom fields for this yet. Add one and it appears on the form straight away.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </Card>

      {modal && (
        <AddFieldModal
          busy={create.isPending || update.isPending}
          field={editing}
          others={rows.filter((f) => f.id !== editing?.id)}
          serverError={error}
          onClose={() => { setModal(false); setEditing(null); setError(""); }}
          onSave={(body) => (editing
            ? update.mutate({ id: editing.id, body: { label: body.label, help_text: body.help_text, data_type: body.data_type, required: body.required, options: body.options } })
            : create.mutate(body))}
        />
      )}
    </>
  );
}

/** The choices typed, each once: " , , ," is no choices at all (BUG-343). */
function parseChoices(raw: string): string[] {
  const seen = new Set<string>();
  return raw.split(",").map((o) => o.trim().replace(/\s+/g, " ")).filter((o) => o && !seen.has(o.toLowerCase()) && seen.add(o.toLowerCase()));
}

function AddFieldModal({
  busy, field, others, serverError, onClose, onSave,
}: {
  busy: boolean;
  /** The field being edited, or null to add one. */
  field: CustomField | null;
  others: CustomField[];
  /** What the API said, shown here rather than behind the dialog (BUG-343). */
  serverError: string;
  onClose: () => void;
  onSave: (body: Parameters<typeof api.createCustomField>[0]) => void;
}) {
  const [label, setLabel] = useState(field?.label ?? "");
  const [fieldKey, setFieldKey] = useState(field?.field_key ?? "");
  const [entity, setEntity] = useState<CustomFieldEntity>(field?.entity ?? "student");
  const [type, setType] = useState<CustomFieldType>(field?.data_type ?? "text");
  const [options, setOptions] = useState(field ? field.options.map((o) => o.label).join(", ") : "");
  const [help, setHelp] = useState(field?.help_text ?? "");
  const [required, setRequired] = useState(field?.required ?? false);
  const [error, setError] = useState("");
  const editing = !!field;

  // The key follows the label until somebody edits it, because it is the one
  // thing that cannot be changed later.
  const effectiveKey = fieldKey || keyFromLabel(label);
  // Said as it is typed, not after Save (BUG-340).
  const sameKey = !editing && others.some((f) => f.entity === entity && f.field_key === effectiveKey);
  const sameLabel = others.find((f) => f.entity === entity && f.label.trim().toLowerCase() === label.trim().toLowerCase() && label.trim());
  const dupWarning = sameKey
    ? `This school already has a "${effectiveKey}" field on ${labelOfEntity(entity)}.`
    : sameLabel ? `${labelOfEntity(entity)} already has a field called "${sameLabel.label}".` : "";

  function submit(e: React.FormEvent) {
    e.preventDefault();
    if (!label.trim()) return setError("Give the field a label.");
    if (!/^[a-z][a-z0-9_]{0,39}$/.test(effectiveKey)) {
      return setError(
        "The stored name must start with a letter and use only lower-case letters, digits and underscores.",
      );
    }
    if (dupWarning) return setError(dupWarning);
    if (CHOICE_TYPES.includes(type) && parseChoices(options).length === 0) {
      return setError("A list to choose from needs at least one choice, separated by commas.");
    }
    onSave({
      entity,
      field_key: effectiveKey,
      label: label.trim(),
      help_text: help.trim() || null,
      data_type: type,
      required,
      options: CHOICE_TYPES.includes(type)
        ? parseChoices(options).map((o) => ({ value: o, label: o }))
        : [],
      active: true,
    });
  }

  return (
    <div className="fixed inset-0 top-[var(--top-h,0px)] left-[var(--nav-w,0px)] z-50 flex" role="dialog" aria-modal="true">
      <div className="absolute inset-0 bg-slate-900/50 backdrop-blur-sm" onClick={onClose} />
      <form onSubmit={submit} className="relative z-10 h-full w-full overflow-y-auto bg-white shadow-2xl">
        <div className="flex items-start justify-between border-b border-slate-100 px-6 py-5">
          <div>
            <h2 className="text-lg font-bold text-ink-900">{editing ? `Edit “${field!.label}”` : "Add a custom field"}</h2>
            <p className="mt-0.5 text-sm text-slate-500">
              It appears on that form at once, and its answers are validated and stored like any other field.
            </p>
          </div>
          <button type="button" onClick={onClose} className="grid h-9 w-9 place-items-center rounded-lg text-slate-400 transition hover:bg-slate-100 hover:text-slate-700"><X className="h-5 w-5" /></button>
        </div>
        <div className="space-y-4 px-6 py-5">
          <div>
            <label className="mb-1.5 block text-xs font-medium text-slate-500">Field label <span className="text-red-500">*</span></label>
            <input autoFocus value={label} onChange={(e) => { setLabel(e.target.value); setError(""); }} placeholder="e.g. Mother tongue" className={inp} />
          </div>
          <div>
            <label className="mb-1.5 block text-xs font-medium text-slate-500">Stored as</label>
            <input
              value={effectiveKey}
              onChange={(e) => { setFieldKey(e.target.value); setError(""); }}
              placeholder="mother_tongue"
              disabled={editing}
              className={`${inp} font-mono text-xs disabled:bg-slate-50`}
            />
            <p className="mt-1 text-xs text-slate-400">
              This cannot be changed once the field holds answers — it is what they are filed under,
              and what an export column and a document template refer to.
            </p>
          </div>
          <div className="grid grid-cols-2 gap-4">
            <div>
              <label className="mb-1.5 block text-xs font-medium text-slate-500">Applies to</label>
              <select value={entity} disabled={editing} onChange={(e) => setEntity(e.target.value as CustomFieldEntity)} className={`${inp} disabled:bg-slate-50`}>
                {ENTITIES.filter((c) => isOnAForm(c.key)).map((c) => <option key={c.key} value={c.key}>{c.label}</option>)}
              </select>
            </div>
            <div>
              <label className="mb-1.5 block text-xs font-medium text-slate-500">Type</label>
              <select value={type} disabled={editing} title={editing ? "A field keeps its type: add a new field for a different one" : undefined} onChange={(e) => { setType(e.target.value as CustomFieldType); setError(""); }} className={`${inp} disabled:bg-slate-50`}>
                {TYPES.map((t) => <option key={t.key} value={t.key}>{t.label}</option>)}
              </select>
            </div>
          </div>
          {CHOICE_TYPES.includes(type) && (
            <div>
              <label className="mb-1.5 block text-xs font-medium text-slate-500">Choices <span className="text-red-500">*</span></label>
              <input value={options} onChange={(e) => { setOptions(e.target.value); setError(""); }} placeholder="Comma-separated, e.g. Hindi, English, Kannada" className={inp} />
            </div>
          )}
          <div>
            <label className="mb-1.5 block text-xs font-medium text-slate-500">Help text</label>
            <input value={help} onChange={(e) => setHelp(e.target.value)} maxLength={500} placeholder="Shown under the field on the form" className={inp} />
          </div>
          <label className="flex cursor-pointer items-center gap-2 text-sm text-slate-700">
            <input type="checkbox" checked={required} onChange={(e) => setRequired(e.target.checked)} className="h-4 w-4 rounded border-slate-300 text-brand-600 focus:ring-brand-200" />
            Required — the form will not save without it
          </label>
          {(error || dupWarning || serverError) && <p className="text-sm font-medium text-red-600">{error || dupWarning || serverError}</p>}
        </div>
        <div className="flex items-center justify-end gap-3 border-t border-slate-100 px-6 py-4">
          <button type="button" onClick={onClose} className="h-11 rounded-xl border border-slate-200 bg-white px-5 text-sm font-semibold text-slate-700 transition hover:bg-slate-50">Cancel</button>
          <button type="submit" disabled={busy} className="inline-flex h-11 items-center gap-2 rounded-xl bg-gradient-to-r from-accent-400 to-accent-500 px-5 text-sm font-semibold text-white transition hover:brightness-95 disabled:opacity-60">
            {editing ? <Save className="h-4 w-4" /> : <Plus className="h-4 w-4" />} {busy ? "Saving…" : editing ? "Save changes" : "Add field"}
          </button>
        </div>
      </form>
    </div>
  );
}
