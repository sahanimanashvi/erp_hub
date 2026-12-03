/**
 * File exports for the staff portal: a real .xlsx workbook, a text PDF and a
 * UTF-8 CSV, built in the browser with no library.
 *
 * The writers live with the principal portal's Reports module, which has used
 * them for every report download; they import nothing, so the staff portal
 * takes the same ones rather than keeping a second copy that could drift.
 */
export {
  buildPdf,
  buildXlsx,
  downloadCsv as downloadCsvFile,
  downloadPdf,
  downloadXlsx,
  pdfTable,
  type Cell,
  type PdfLine,
} from "@principal/lib/exports";
