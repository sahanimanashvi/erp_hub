/**
 * PDFs in and out of the board.
 *
 * In: each page of a notes PDF becomes a picture, one board page each, so the
 * teacher can write over it. pdf.js is loaded only when a PDF is opened.
 *
 * Out: board pages (as JPEG pictures) written into a PDF for My Notes. A PDF
 * made of full-page pictures needs nothing but the JPEG bytes, so this writes
 * one directly rather than shipping a PDF library to every portal.
 */

export type PagePicture = { dataURL: string; width: number; height: number };

const MAX_PDF_PAGES = 40;

/** Render a PDF's pages to PNG pictures, at most MAX_PDF_PAGES. */
export async function pdfToPictures(data: ArrayBuffer, scale = 1.6): Promise<PagePicture[]> {
  const pdfjs = await import("pdfjs-dist");
  if (!pdfjs.GlobalWorkerOptions.workerSrc) {
    pdfjs.GlobalWorkerOptions.workerSrc = new URL(
      "pdfjs-dist/build/pdf.worker.min.mjs",
      import.meta.url,
    ).toString();
  }
  const doc = await pdfjs.getDocument({ data }).promise;
  const out: PagePicture[] = [];
  for (let i = 1; i <= Math.min(doc.numPages, MAX_PDF_PAGES); i++) {
    const page = await doc.getPage(i);
    const vp = page.getViewport({ scale });
    const canvas = document.createElement("canvas");
    canvas.width = Math.ceil(vp.width);
    canvas.height = Math.ceil(vp.height);
    const ctx = canvas.getContext("2d")!;
    ctx.fillStyle = "#ffffff";
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    await page.render({ canvasContext: ctx, viewport: vp }).promise;
    out.push({ dataURL: canvas.toDataURL("image/png"), width: canvas.width, height: canvas.height });
  }
  await doc.destroy();
  return out;
}

/** A picture file (PNG/JPEG/WebP) as one page picture. */
export function imageToPicture(blob: Blob): Promise<PagePicture> {
  return new Promise((resolve, reject) => {
    const r = new FileReader();
    r.onerror = () => reject(new Error("Could not read that picture."));
    r.onload = () => {
      const dataURL = String(r.result);
      const img = new Image();
      img.onload = () => resolve({ dataURL, width: img.naturalWidth, height: img.naturalHeight });
      img.onerror = () => reject(new Error("That picture could not be opened."));
      img.src = dataURL;
    };
    r.readAsDataURL(blob);
  });
}

async function toJpeg(blob: Blob): Promise<{ bytes: Uint8Array; w: number; h: number }> {
  const url = URL.createObjectURL(blob);
  try {
    const img = await new Promise<HTMLImageElement>((res, rej) => {
      const i = new Image();
      i.onload = () => res(i);
      i.onerror = () => rej(new Error("Could not draw the board."));
      i.src = url;
    });
    const c = document.createElement("canvas");
    c.width = img.naturalWidth;
    c.height = img.naturalHeight;
    const ctx = c.getContext("2d")!;
    ctx.fillStyle = "#ffffff";
    ctx.fillRect(0, 0, c.width, c.height);
    ctx.drawImage(img, 0, 0);
    const jpeg = await new Promise<Blob>((res, rej) =>
      c.toBlob((b) => (b ? res(b) : rej(new Error("Could not draw the board."))), "image/jpeg", 0.9),
    );
    return { bytes: new Uint8Array(await jpeg.arrayBuffer()), w: c.width, h: c.height };
  } finally {
    URL.revokeObjectURL(url);
  }
}

/** Board pages (PNG blobs) as one PDF, a page per board page, A4-wide. */
export async function picturesToPdf(pngs: Blob[]): Promise<Blob> {
  const images = await Promise.all(pngs.map(toJpeg));
  const enc = new TextEncoder();
  const parts: (Uint8Array | string)[] = [];
  const offsets: number[] = [];
  let length = 0;
  const push = (p: Uint8Array | string) => {
    parts.push(p);
    length += typeof p === "string" ? enc.encode(p).length : p.length;
  };
  const obj = (n: number, body: (Uint8Array | string)[]) => {
    offsets[n] = length;
    push(`${n} 0 obj\n`);
    body.forEach(push);
    push("\nendobj\n");
  };

  push("%PDF-1.4\n%\xE2\xE3\xCF\xD3\n");
  // 1 catalog, 2 pages, then per page: page, content, image.
  const pageIds = images.map((_, i) => 3 + i * 3);
  obj(1, ["<< /Type /Catalog /Pages 2 0 R >>"]);
  obj(2, [`<< /Type /Pages /Kids [${pageIds.map((id) => `${id} 0 R`).join(" ")}] /Count ${images.length} >>`]);
  images.forEach((img, i) => {
    const [pageId, contentId, imageId] = [3 + i * 3, 4 + i * 3, 5 + i * 3];
    const w = 595;
    const h = Math.round((595 * img.h) / img.w);
    const draw = `q ${w} 0 0 ${h} 0 0 cm /Im0 Do Q`;
    obj(pageId, [
      `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${w} ${h}] ` +
        `/Resources << /XObject << /Im0 ${imageId} 0 R >> >> /Contents ${contentId} 0 R >>`,
    ]);
    obj(contentId, [`<< /Length ${draw.length} >>\nstream\n${draw}\nendstream`]);
    obj(imageId, [
      `<< /Type /XObject /Subtype /Image /Width ${img.w} /Height ${img.h} ` +
        `/ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${img.bytes.length} >>\nstream\n`,
      img.bytes,
      "\nendstream",
    ]);
  });
  const total = 3 + images.length * 3;
  const xref = length;
  let table = `xref\n0 ${total}\n0000000000 65535 f \n`;
  for (let n = 1; n < total; n++) table += `${String(offsets[n]).padStart(10, "0")} 00000 n \n`;
  push(table);
  push(`trailer\n<< /Size ${total} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`);
  return new Blob(
    parts.map((p) => (typeof p === "string" ? enc.encode(p) : p)) as BlobPart[],
    { type: "application/pdf" },
  );
}
