"use client";

import { useCallback, useRef, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { ImagePlus, Loader2, Trash2, Upload } from "lucide-react";
import { api, type SiteMedia } from "@skolar/api";
import { Toast, useToast } from "@principal/components/actions";
import { Button, Card, ErrorState, PageHeader, Spinner } from "@principal/components/ui";
import { useSiteMedia } from "@principal/lib/site";

/**
 * The school's photographs.
 *
 * This screen exists because of what the editor stopped being. Images used to
 * be chosen through a picker inside the block inspector — you clicked an image
 * field, a dialog opened, you uploaded or picked. With pages written as HTML
 * there is no image field to click, and the assistant is explicitly forbidden
 * from inventing imagery or substituting a stand-in. So a school that is not
 * migrating from an old site needs somewhere to put its own photographs, or the
 * assistant has nothing true to build with.
 *
 * That makes this a plain library rather than a picker: upload, look, delete.
 * The assistant reads it with list_media and uses what is here.
 */
export default function WebsiteMediaPage() {
  const qc = useQueryClient();
  const media = useSiteMedia();
  const [toast, notify] = useToast();
  const [busy, setBusy] = useState(false);
  const [dragging, setDragging] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);

  const upload = useCallback(
    async (files: FileList | File[] | null) => {
      const list = Array.from(files ?? []).filter((f) => f.type.startsWith("image/"));
      if (!list.length) return;
      setBusy(true);
      try {
        for (const file of list) {
          const { data_b64, width, height } = await readImage(file);
          await api.uploadSiteMedia({
            filename: file.name,
            content_type: file.type,
            data_b64,
            // The filename is a poor caption but a real one, and it is what the
            // assistant reads to decide what a photograph shows. Better a weak
            // description than none.
            alt_text: file.name.replace(/\.[^.]+$/, "").replace(/[-_]+/g, " "),
            width,
            height,
          });
        }
        await qc.invalidateQueries({ queryKey: ["site-media"] });
        notify(`${list.length} photograph${list.length === 1 ? "" : "s"} added ✓`);
      } catch (e) {
        notify((e as Error).message);
      } finally {
        setBusy(false);
      }
    },
    [notify, qc],
  );

  async function remove(item: SiteMedia) {
    if (!window.confirm(`Delete "${item.filename}"? Any page using it will lose that image.`)) return;
    try {
      await api.deleteSiteMedia(item.id);
      await qc.invalidateQueries({ queryKey: ["site-media"] });
      notify("Deleted");
    } catch (e) {
      notify((e as Error).message);
    }
  }

  if (media.isLoading) return <Spinner />;
  if (media.error) return <ErrorState message={(media.error as Error).message} />;

  const items = media.data ?? [];

  return (
    <div className="w-full space-y-6">
      <PageHeader
        title="Photographs"
        action={
          <Button onClick={() => fileRef.current?.click()} disabled={busy}>
            {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <Upload className="h-4 w-4" />}
            Upload
          </Button>
        }
      />

      <input
        ref={fileRef}
        type="file"
        accept="image/*"
        multiple
        hidden
        onChange={(e) => { void upload(e.target.files); e.target.value = ""; }}
      />

      <div
        onDragOver={(e) => { e.preventDefault(); setDragging(true); }}
        onDragLeave={() => setDragging(false)}
        onDrop={(e) => { e.preventDefault(); setDragging(false); void upload(e.dataTransfer.files); }}
        className={`rounded-2xl border-2 border-dashed p-8 text-center transition ${
          dragging ? "border-brand-400 bg-brand-50" : "border-slate-200 bg-white"
        }`}
      >
        <ImagePlus className="mx-auto h-6 w-6 text-slate-400" />
        <p className="mt-2 text-sm font-semibold text-slate-700">
          Drop photographs here
        </p>
        <p className="mt-1 text-xs text-slate-500">
          PNG, JPEG, WebP, GIF or SVG · up to 8 MB each
        </p>
      </div>

      {items.length === 0 ? (
        <Card>
          <p className="text-sm text-slate-500">
            Nothing here yet. Upload your logo and a few photographs of the school
            — the assistant will use them when it writes your pages. If you are
            moving from an existing website, the importer brings its photographs
            across for you.
          </p>
        </Card>
      ) : (
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5">
          {items.map((item) => (
            <Card key={item.id} className="group relative overflow-hidden !p-0">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img
                src={item.url}
                alt={item.alt_text ?? item.filename}
                className="h-32 w-full bg-slate-50 object-contain"
              />
              <div className="border-t border-slate-100 px-2.5 py-2">
                <p className="truncate text-xs font-medium text-slate-700" title={item.filename}>
                  {item.filename}
                </p>
                <p className="text-[10.5px] text-slate-400">
                  {item.width && item.height ? `${item.width}×${item.height} · ` : ""}
                  {Math.max(1, Math.round(item.size_bytes / 1024))} KB
                </p>
              </div>
              <button
                onClick={() => void remove(item)}
                title="Delete"
                className="absolute right-1.5 top-1.5 grid h-7 w-7 place-items-center rounded-lg bg-white/90 text-slate-500 opacity-0 shadow-sm transition group-hover:opacity-100 hover:text-rose-600"
              >
                <Trash2 className="h-3.5 w-3.5" />
              </button>
            </Card>
          ))}
        </div>
      )}

      <Toast message={toast} />
    </div>
  );
}

/** Read a File as a data URL, plus its natural size. */
async function readImage(
  file: File,
): Promise<{ data_b64: string; width: number | null; height: number | null }> {
  const dataUrl: string = await new Promise((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => resolve(String(r.result));
    r.onerror = () => reject(new Error("That file could not be read."));
    r.readAsDataURL(file);
  });
  // Best-effort: an SVG or a corrupt file simply has no intrinsic size, which
  // the backend accepts as null rather than refusing the upload.
  const size = await new Promise<{ width: number | null; height: number | null }>((resolve) => {
    const img = new Image();
    img.onload = () => resolve({ width: img.naturalWidth || null, height: img.naturalHeight || null });
    img.onerror = () => resolve({ width: null, height: null });
    img.src = dataUrl;
  });
  return { data_b64: dataUrl, ...size };
}
