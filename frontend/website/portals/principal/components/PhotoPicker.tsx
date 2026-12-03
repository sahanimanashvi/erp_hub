"use client";

/**
 * Square photo picker for people records (students, staff).
 *
 * The picked image is downscaled and re-encoded in the browser, then carried as
 * a data URL in the record's `profile` JSONB. That is deliberate: there is no
 * file-upload endpoint on erp-service, and the MinIO bucket the platform would
 * otherwise use is remote — so a photo taken here would be unusable whenever
 * that host is unreachable. Resizing first keeps a typical phone photo (2-5 MB)
 * down to roughly 20-40 KB, which is reasonable to store inline and renders
 * instantly with no second request.
 *
 * If object storage is wired up later, only `fileToDataUrl` needs to change —
 * callers keep handing a URL string to `profile.photoUrl`, which the students
 * table already reads.
 */

import { useRef, useState } from "react";
import { Camera, Loader2, Trash2, User } from "lucide-react";

/** Longest edge of the stored image. Enough for a list avatar or an ID card. */
const MAX_EDGE = 320;
const QUALITY = 0.82;
/** Refuse anything that still encodes large, rather than bloating a DB row. */
const MAX_BYTES = 300_000;

/**
 * Resize, square-crop and encode an image as a data URL.
 *
 * Exported because any screen that saves a photo must store THIS, not
 * `URL.createObjectURL(file)` — a blob: URL is scoped to the tab that made it,
 * so persisting one writes a reference that is dead the moment the page closes
 * (and reads as a broken image everywhere else).
 */
export async function fileToDataUrl(file: File): Promise<string> {
  const bitmap = await createImageBitmap(file);
  // Cover-crop to a square so avatars line up regardless of the source aspect.
  const edge = Math.min(bitmap.width, bitmap.height);
  const sx = (bitmap.width - edge) / 2;
  const sy = (bitmap.height - edge) / 2;
  const size = Math.min(edge, MAX_EDGE);

  const canvas = document.createElement("canvas");
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("Could not process the image in this browser");
  ctx.drawImage(bitmap, sx, sy, edge, edge, 0, 0, size, size);
  bitmap.close?.();

  return canvas.toDataURL("image/jpeg", QUALITY);
}

export function PhotoPicker({
  value,
  onChange,
  label = "Photo",
  hint = "JPG or PNG — square crop, optional",
}: {
  value: string;
  onChange: (dataUrl: string) => void;
  label?: string;
  hint?: string;
}) {
  const inputRef = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  async function pick(file?: File) {
    if (!file) return;
    setError("");
    if (!file.type.startsWith("image/")) {
      setError("That file is not an image.");
      return;
    }
    setBusy(true);
    try {
      const url = await fileToDataUrl(file);
      if (url.length > MAX_BYTES) {
        setError("That image is too large even after resizing. Try a smaller one.");
        return;
      }
      onChange(url);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not read that image.");
    } finally {
      setBusy(false);
      // Allow re-picking the same file after a remove.
      if (inputRef.current) inputRef.current.value = "";
    }
  }

  return (
    <div>
      <label className="mb-1.5 block text-xs font-medium text-slate-500">{label}</label>
      <div className="flex items-center gap-4">
        <div className="grid h-20 w-20 shrink-0 place-items-center overflow-hidden rounded-2xl border border-slate-200 bg-slate-50">
          {value ? (
            // eslint-disable-next-line @next/next/no-img-element -- data URL, not a remote asset
            <img loading="lazy" decoding="async" src={value} alt="" className="h-full w-full object-cover" />
          ) : (
            <User className="h-7 w-7 text-slate-300" />
          )}
        </div>

        <div className="min-w-0">
          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              disabled={busy}
              onClick={() => inputRef.current?.click()}
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 px-3 py-1.5 text-xs font-semibold text-slate-700 transition hover:border-brand-300 hover:text-brand-700 disabled:opacity-50"
            >
              {busy ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Camera className="h-3.5 w-3.5" />}
              {value ? "Change photo" : "Upload photo"}
            </button>
            {value && !busy && (
              <button
                type="button"
                onClick={() => {
                  onChange("");
                  setError("");
                }}
                className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 px-3 py-1.5 text-xs font-semibold text-ink-700 transition hover:border-red-200 hover:text-red-600"
              >
                <Trash2 className="h-3.5 w-3.5" /> Remove
              </button>
            )}
          </div>
          <p className="mt-1.5 text-xs text-slate-400">{error || hint}</p>
        </div>
      </div>

      <input
        ref={inputRef}
        type="file"
        accept="image/*"
        className="hidden"
        onChange={(e) => pick(e.target.files?.[0])}
      />
    </div>
  );
}
