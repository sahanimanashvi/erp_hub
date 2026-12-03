"use client";

/**
 * The inputs for a school's own fields (master spec §5).
 *
 * A definition made in Settings → Custom Fields has to appear on the matching
 * form, or the engine is only half there: §1 forbids a field that is
 * "configurable but hard-coded elsewhere". This renders them from the API's own
 * definitions, so a field added at ten o'clock is collected at ten past.
 *
 * The values are handed back as one object, which the caller stores under
 * ``custom`` in the entity's bag — the shape the API validates against.
 *
 * Shared rather than per-portal because the same definitions are collected on the
 * Add Student form, the Add Staff form and the admission form.
 */

import type { ReactNode } from "react";

/**
 * One field definition, declared structurally rather than imported from
 * @skolar/api — like AttachmentViewer and HolidayCalendar, so this package stays
 * free of a dependency on the API client. `api.customFields()` returns exactly
 * this shape.
 */
export type CustomFieldDef = {
  id: string;
  field_key: string;
  label: string;
  help_text: string | null;
  data_type:
    | "text" | "textarea" | "number" | "decimal" | "date" | "datetime" | "boolean"
    | "select" | "multiselect" | "file" | "image" | "email" | "phone" | "url";
  required: boolean;
  default_value: string | null;
  options: { value: string; label: string }[];
  active: boolean;
};

export type CustomFieldValues = Record<string, unknown>;

const inputClass =
  "w-full rounded-xl border border-slate-200 px-3.5 py-2.5 text-sm text-ink-800 outline-none placeholder:text-slate-400 focus:border-brand-500 focus:ring-2 focus:ring-brand-100";

/** The HTML input type for a field, where one maps cleanly. */
function inputTypeFor(type: CustomFieldDef["data_type"]): string {
  switch (type) {
    case "number":
      return "number";
    case "decimal":
      return "number";
    case "date":
      return "date";
    case "datetime":
      return "datetime-local";
    case "email":
      return "email";
    case "phone":
      return "tel";
    case "url":
      return "url";
    default:
      return "text";
  }
}

export function CustomFieldInputs({
  fields,
  values,
  onChange,
  errors,
  disabled,
}: {
  fields: CustomFieldDef[];
  values: CustomFieldValues;
  onChange: (next: CustomFieldValues) => void;
  /** Field-level errors from the API, keyed by field_key (§45). */
  errors?: Record<string, string>;
  disabled?: boolean;
}): ReactNode {
  const active = fields.filter((f) => f.active);
  if (active.length === 0) return null;

  const set = (key: string, value: unknown) => onChange({ ...values, [key]: value });

  return (
    <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
      {active.map((f) => {
        const error = errors?.[f.field_key];
        const value = values[f.field_key];
        const label = (
          <label className="mb-1.5 block text-sm font-semibold text-slate-700" htmlFor={`cf-${f.id}`}>
            {f.label}
            {f.required && <span className="ml-0.5 text-red-500">*</span>}
          </label>
        );
        const help = f.help_text ? (
          <p className="mt-1 text-xs text-slate-400">{f.help_text}</p>
        ) : null;
        // A field-level message replaces the help text: showing both pushes the
        // error away from the input it belongs to.
        const foot = error ? (
          <p className="mt-1 text-xs font-semibold text-red-600" role="alert">{error}</p>
        ) : help;
        const cls = error ? `${inputClass} border-red-300 focus:border-red-400 focus:ring-red-100` : inputClass;

        if (f.data_type === "boolean") {
          return (
            <div key={f.id} className="flex flex-col justify-end">
              <label className="flex cursor-pointer items-center gap-2 text-sm font-semibold text-slate-700">
                <input
                  id={`cf-${f.id}`}
                  type="checkbox"
                  disabled={disabled}
                  checked={value === true || value === "true"}
                  onChange={(e) => set(f.field_key, e.target.checked)}
                  className="h-4 w-4 rounded border-slate-300 text-brand-600 focus:ring-brand-200"
                />
                {f.label}
                {f.required && <span className="text-red-500">*</span>}
              </label>
              {foot}
            </div>
          );
        }

        if (f.data_type === "textarea") {
          return (
            <div key={f.id} className="sm:col-span-2 lg:col-span-3">
              {label}
              <textarea
                id={`cf-${f.id}`}
                rows={2}
                disabled={disabled}
                value={typeof value === "string" ? value : ""}
                onChange={(e) => set(f.field_key, e.target.value)}
                className={cls}
              />
              {foot}
            </div>
          );
        }

        if (f.data_type === "select") {
          return (
            <div key={f.id}>
              {label}
              <select
                id={`cf-${f.id}`}
                disabled={disabled}
                value={typeof value === "string" ? value : ""}
                onChange={(e) => set(f.field_key, e.target.value)}
                className={cls}
              >
                <option value="">Select…</option>
                {f.options.map((o) => (
                  <option key={o.value} value={o.value}>{o.label}</option>
                ))}
              </select>
              {foot}
            </div>
          );
        }

        if (f.data_type === "multiselect") {
          const chosen = Array.isArray(value) ? (value as string[]) : [];
          return (
            <div key={f.id}>
              {label}
              <div className={`${cls} flex flex-wrap gap-2 py-2`}>
                {f.options.map((o) => (
                  <label key={o.value} className="flex cursor-pointer items-center gap-1.5 text-xs text-slate-700">
                    <input
                      type="checkbox"
                      disabled={disabled}
                      checked={chosen.includes(o.value)}
                      onChange={(e) =>
                        set(
                          f.field_key,
                          e.target.checked
                            ? [...chosen, o.value]
                            : chosen.filter((c) => c !== o.value),
                        )
                      }
                      className="h-3.5 w-3.5 rounded border-slate-300 text-brand-600"
                    />
                    {o.label}
                  </label>
                ))}
              </div>
              {foot}
            </div>
          );
        }

        if (f.data_type === "file" || f.data_type === "image") {
          const held = typeof value === "string" && value ? value : "";
          return (
            <div key={f.id}>
              {label}
              <input
                id={`cf-${f.id}`}
                type="file"
                disabled={disabled}
                accept={f.data_type === "image" ? "image/*" : undefined}
                onChange={(e) => {
                  const file = e.target.files?.[0];
                  if (!file) return;
                  // Read as a data URL, which is what every other upload on these
                  // forms already does — the API stores a reference, not bytes in
                  // a query.
                  const reader = new FileReader();
                  reader.onload = () => set(f.field_key, String(reader.result ?? ""));
                  reader.readAsDataURL(file);
                }}
                className={cls}
              />
              {held && <p className="mt-1 truncate text-xs text-emerald-600">A file is attached.</p>}
              {foot}
            </div>
          );
        }

        return (
          <div key={f.id}>
            {label}
            <input
              id={`cf-${f.id}`}
              type={inputTypeFor(f.data_type)}
              step={f.data_type === "decimal" ? "any" : undefined}
              disabled={disabled}
              value={value === null || value === undefined ? "" : String(value)}
              onChange={(e) => set(f.field_key, e.target.value)}
              className={cls}
            />
            {foot}
          </div>
        );
      })}
    </div>
  );
}

/**
 * Field-level errors out of the API's envelope, keyed by field (§45).
 *
 * The backend answers `{error: {details: {errors: [{field, message}]}}}` and the
 * form attaches each message to its own input — the alternative is the
 * "something went wrong" §45 explicitly forbids.
 */
export function customFieldErrors(err: unknown): Record<string, string> {
  const details = (err as { error?: { details?: { errors?: unknown } } })?.error?.details?.errors;
  if (!Array.isArray(details)) return {};
  const out: Record<string, string> = {};
  for (const item of details) {
    const row = item as { field?: unknown; message?: unknown };
    if (typeof row.field === "string" && typeof row.message === "string") {
      out[row.field] = row.message;
    }
  }
  return out;
}

/** One stored value as a person reads it: an option's label, not its key. */
function displayOf(f: CustomFieldDef, raw: unknown): string {
  const optionLabel = (v: unknown) =>
    f.options.find((o) => o.value === String(v))?.label ?? String(v);
  switch (f.data_type) {
    case "boolean":
      return raw === true || raw === "true" ? "Yes" : "No";
    case "select":
      return optionLabel(raw);
    case "multiselect":
      return (Array.isArray(raw) ? raw : [raw]).map(optionLabel).join(", ");
    default:
      return String(raw);
  }
}

function isBlank(raw: unknown): boolean {
  return (
    raw === null ||
    raw === undefined ||
    (typeof raw === "string" && raw.trim() === "") ||
    (Array.isArray(raw) && raw.length === 0)
  );
}

/** Whether any active definition holds an answer — i.e. whether a readout would show anything. */
export function hasCustomFieldValues(
  fields: CustomFieldDef[],
  values: CustomFieldValues | null | undefined,
): boolean {
  return fields.some((f) => f.active && !isBlank(values?.[f.field_key]));
}

/**
 * The saved answers to a school's own fields, read-only, for a profile page.
 *
 * Only active definitions that hold a value are shown, each under the label the
 * school gave it — a field switched off in Settings stops appearing here, and an
 * unanswered one is not padded out with a dash. Renders nothing when there is
 * nothing to show, so the caller can decide whether to draw a card at all.
 */
export function CustomFieldReadout({
  fields,
  values,
}: {
  fields: CustomFieldDef[];
  values: CustomFieldValues | null | undefined;
}): ReactNode {
  const shown = fields.filter((f) => f.active && !isBlank(values?.[f.field_key]));
  if (shown.length === 0) return null;
  return (
    <div className="grid gap-x-6 gap-y-3 sm:grid-cols-2 lg:grid-cols-3">
      {shown.map((f) => {
        const raw = values?.[f.field_key];
        const isFile = f.data_type === "file" || f.data_type === "image";
        const isUrl = f.data_type === "url";
        return (
          <div key={f.id} className="min-w-0">
            <p className="text-xs text-slate-400">{f.label}</p>
            {isFile || isUrl ? (
              <a
                href={String(raw)}
                target="_blank"
                rel="noreferrer"
                download={isFile ? f.label : undefined}
                className="block truncate text-sm font-semibold text-brand-600 hover:underline"
              >
                {isFile ? "View / Download" : String(raw)}
              </a>
            ) : (
              <p className="break-words text-sm font-semibold text-ink-800">{displayOf(f, raw)}</p>
            )}
          </div>
        );
      })}
    </div>
  );
}

/** The initial values for a set of definitions, honouring their defaults. */
export function initialCustomValues(
  fields: CustomFieldDef[],
  stored?: CustomFieldValues,
): CustomFieldValues {
  const out: CustomFieldValues = {};
  for (const f of fields) {
    if (!f.active) continue;
    const held = stored?.[f.field_key];
    if (held !== undefined && held !== null) {
      out[f.field_key] = held;
    } else if (f.default_value) {
      out[f.field_key] = f.data_type === "multiselect" ? [f.default_value] : f.default_value;
    }
  }
  return out;
}
