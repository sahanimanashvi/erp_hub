/**
 * Reading a spreadsheet the user picks: CSV directly, and .xlsx natively (an .xlsx is a zip of XML, and the browser
 * inflates zip entries with DecompressionStream, so no library). The same parser Upload Student has used; kept here
 * so other import screens can share it.
 */

// Minimal CSV parser (quotes, doubled-quotes, CRLF); keeps every non-empty row.
export function parseCsv(text: string): string[][] {
  const rows: string[][] = [];
  let cur: string[] = [], field = "", q = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (q) {
      if (c === '"') { if (text[i + 1] === '"') { field += '"'; i++; } else q = false; }
      else field += c;
    } else if (c === '"') q = true;
    else if (c === ",") { cur.push(field); field = ""; }
    else if (c === "\n" || c === "\r") { if (c === "\r" && text[i + 1] === "\n") i++; cur.push(field); rows.push(cur); cur = []; field = ""; }
    else field += c;
  }
  if (field !== "" || cur.length) { cur.push(field); rows.push(cur); }
  return rows.filter((r) => r.some((x) => x.trim()));
}

/** Read one entry of a zip (store / deflate) via the central directory. */
async function unzipEntry(buf: ArrayBuffer, wanted: string): Promise<Uint8Array | null> {
  const dv = new DataView(buf);
  const bytes = new Uint8Array(buf);
  // End-of-central-directory record: scan back from the end for its signature.
  let eocd = -1;
  for (let i = buf.byteLength - 22; i >= Math.max(0, buf.byteLength - 66_000); i--) {
    if (dv.getUint32(i, true) === 0x06054b50) { eocd = i; break; }
  }
  if (eocd < 0) return null;
  const count = dv.getUint16(eocd + 10, true);
  let p = dv.getUint32(eocd + 16, true);
  const dec = new TextDecoder();
  for (let n = 0; n < count; n++) {
    if (dv.getUint32(p, true) !== 0x02014b50) return null;
    const method = dv.getUint16(p + 10, true);
    const compSize = dv.getUint32(p + 20, true);
    const nameLen = dv.getUint16(p + 28, true), extraLen = dv.getUint16(p + 30, true), commentLen = dv.getUint16(p + 32, true);
    const local = dv.getUint32(p + 42, true);
    const name = dec.decode(bytes.subarray(p + 46, p + 46 + nameLen));
    p += 46 + nameLen + extraLen + commentLen;
    if (name !== wanted) continue;
    const lNameLen = dv.getUint16(local + 26, true), lExtraLen = dv.getUint16(local + 28, true);
    const start = local + 30 + lNameLen + lExtraLen;
    const data = bytes.slice(start, start + compSize);
    if (method === 0) return data;
    if (method !== 8) return null;
    const ds = new DecompressionStream("deflate-raw");
    const stream = new Blob([data]).stream().pipeThrough(ds);
    return new Uint8Array(await new Response(stream).arrayBuffer());
  }
  return null;
}

/** Excel serial date (days since 1899-12-30) → YYYY-MM-DD. */
function serialToIso(n: number): string {
  const d = new Date(Date.UTC(1899, 11, 30) + Math.round(n) * 86_400_000);
  return d.toISOString().slice(0, 10);
}

/** First worksheet of an .xlsx as rows of strings (shared + inline strings, numbers, dates by style). */
export async function parseXlsx(buf: ArrayBuffer): Promise<string[][]> {
  const dec = new TextDecoder();
  const xml = (u8: Uint8Array | null) => (u8 ? new DOMParser().parseFromString(dec.decode(u8), "application/xml") : null);
  const sst = xml(await unzipEntry(buf, "xl/sharedStrings.xml"));
  const shared: string[] = sst ? Array.from(sst.getElementsByTagName("si")).map((si) => Array.from(si.getElementsByTagName("t")).map((t) => t.textContent ?? "").join("")) : [];
  // Date-styled numeric cells: cellXfs index → numFmtId; built-in 14–22 / 45–47 and custom formats with d/m/y are dates.
  const styles = xml(await unzipEntry(buf, "xl/styles.xml"));
  const dateFmtIds = new Set<number>([14, 15, 16, 17, 18, 19, 20, 21, 22, 45, 46, 47]);
  if (styles) {
    for (const nf of Array.from(styles.getElementsByTagName("numFmt"))) {
      const code = (nf.getAttribute("formatCode") ?? "").toLowerCase();
      if (/[dmy]/.test(code.replace(/\[.*?\]/g, "")) && !/[#0]/.test(code)) dateFmtIds.add(Number(nf.getAttribute("numFmtId")));
    }
  }
  const xfs = styles ? Array.from(styles.getElementsByTagName("cellXfs")[0]?.getElementsByTagName("xf") ?? []) : [];
  const isDateStyle = (s: number) => dateFmtIds.has(Number(xfs[s]?.getAttribute("numFmtId") ?? -1));
  const sheet = xml(await unzipEntry(buf, "xl/worksheets/sheet1.xml"));
  if (!sheet) throw new Error("Couldn't read the first worksheet of this Excel file.");
  const rows: string[][] = [];
  for (const row of Array.from(sheet.getElementsByTagName("row"))) {
    const out: string[] = [];
    for (const c of Array.from(row.getElementsByTagName("c"))) {
      const ref = c.getAttribute("r") ?? "";
      const colLetters = ref.replace(/\d+/g, "");
      let idx = 0;
      for (const ch of colLetters) idx = idx * 26 + (ch.charCodeAt(0) - 64);
      idx = Math.max(0, idx - 1);
      const t = c.getAttribute("t");
      const v = c.getElementsByTagName("v")[0]?.textContent ?? "";
      let val = "";
      if (t === "s") val = shared[Number(v)] ?? "";
      else if (t === "inlineStr") val = Array.from(c.getElementsByTagName("t")).map((x) => x.textContent ?? "").join("");
      else if (t === "b") val = v === "1" ? "TRUE" : "FALSE";
      else if (v !== "" && isDateStyle(Number(c.getAttribute("s") ?? -1)) && !Number.isNaN(Number(v))) val = serialToIso(Number(v));
      else val = v;
      while (out.length < idx) out.push("");
      out[idx] = val;
    }
    rows.push(out);
  }
  return rows.filter((r) => r.some((x) => x.trim()));
}

/** Rows of a picked .csv / .xlsx file. */
export async function readSheet(file: File): Promise<string[][]> {
  if (/\.xlsx$/i.test(file.name)) return parseXlsx(await file.arrayBuffer());
  if (/\.xls$/i.test(file.name)) throw new Error("Save the file as .xlsx or .csv first (the old .xls format can't be read).");
  return parseCsv(await file.text());
}
