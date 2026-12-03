/**
 * What a study file may be, and how to say no to one that isn't.
 *
 * Lesson Plans and Resources both had a bare `<input type="file">` — no
 * `accept`, and nothing checking the type on the way through — so a .exe was
 * accepted into the form, given a title, and sat there ready to send to a
 * class. The size limit was stated in the label ("up to 10 MB") and an 11 MB
 * file was dropped without a word.
 *
 * The list mirrors `_ALLOWED_EXTENSIONS` in erp-service's course_materials
 * route, which is the one that actually decides: `accept` is a file-picker
 * filter and a determined browser ignores it, so this is a courtesy to the
 * teacher rather than the control. Keep the two in step.
 */
export const ALLOWED_EXTENSIONS = [
  "pdf", "doc", "docx", "odt", "rtf", "txt", "md",
  "ppt", "pptx", "odp", "xls", "xlsx", "ods", "csv",
  "png", "jpg", "jpeg", "gif", "webp", "svg", "bmp", "heic",
  "mp3", "wav", "m4a", "ogg", "mp4", "webm", "mov", "avi", "mkv",
  "zip",
] as const;

/** For the `accept` attribute — what the OS file dialog offers by default. */
export const ACCEPT_ATTR = ALLOWED_EXTENSIONS.map((e) => `.${e}`).join(",");

/** The server's own ceiling (~10 MB raw, before base64). */
export const MAX_UPLOAD_BYTES = 10 * 1024 * 1024;

/**
 * Why this file can't be uploaded, or null if it can.
 *
 * Returns a sentence rather than a boolean because every caller needs one: the
 * whole defect was that a rejected file produced no message at all, so the
 * teacher watched a picker close and nothing happen.
 */
export function rejectUpload(file: File): string | null {
  const ext = file.name.includes(".") ? file.name.split(".").pop()!.toLowerCase() : "";
  if (!ext) {
    return `“${file.name}” has no file extension, so we can't tell what it is.`;
  }
  if (!(ALLOWED_EXTENSIONS as readonly string[]).includes(ext)) {
    return `.${ext} files can't be shared with a class. Use a document, image, audio, video or PDF.`;
  }
  if (file.size > MAX_UPLOAD_BYTES) {
    const mb = (file.size / 1024 / 1024).toFixed(1);
    return `“${file.name}” is ${mb} MB — the limit is 10 MB.`;
  }
  return null;
}
