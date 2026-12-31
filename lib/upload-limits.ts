/**
 * How large an upload may be: the one place each limit is written. The server
 * enforces these, and every screen, marketing page and help answer that states
 * a limit reads it from here, so what is promised is what is enforced.
 *
 * No server code and no imports: dashboard and marketing components load it.
 */

const MB = 1024 ** 2;

/** Vercel refuses a function's request body over 4.5 MB before any code runs, so this is the most a route can take. */
export const MAX_THROUGH_ROUTE_BYTES = 4 * MB;

/** Photos: products, blog covers, marketplace previews, and those an import copies. Larger than a route takes, so see `POST /api/uploads/direct`. */
export const MAX_PHOTO_BYTES = 5 * MB;
export const PHOTO_EXTENSIONS: Record<string, string> = {
  "image/png": "png",
  "image/jpeg": "jpg",
  "image/webp": "webp",
};

/** Pictures one message to the brand or Catalog agent may carry. Each is a photo as above. */
export const MAX_CHAT_PICTURES = 6;

/** Documents one message to those agents may carry (D176), and how large each may be. */
export const MAX_CHAT_DOCUMENTS = 4;
export const MAX_CHAT_DOCUMENT_BYTES = 20 * MB;
/** By the end of the file's name: a computer without Office gives a Word file no type at all. */
export const CHAT_DOCUMENT_TYPES: Record<string, { mediaType: string; label: string }> = {
  pdf: { mediaType: "application/pdf", label: "PDF" },
  docx: { mediaType: "application/vnd.openxmlformats-officedocument.wordprocessingml.document", label: "Word document" },
  xlsx: { mediaType: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", label: "Excel workbook" },
  pptx: { mediaType: "application/vnd.openxmlformats-officedocument.presentationml.presentation", label: "PowerPoint presentation" },
  rtf: { mediaType: "application/rtf", label: "Rich text" },
  csv: { mediaType: "text/csv", label: "CSV" },
  tsv: { mediaType: "text/tab-separated-values", label: "TSV" },
  txt: { mediaType: "text/plain", label: "Text" },
  md: { mediaType: "text/markdown", label: "Markdown" },
};

/**
 * One file a merchant sells. Storage itself takes far more; this bounds what
 * one shared download link can cost, since Markii pays for every download (G5).
 * All of a merchant's files together are bounded by their plan (`lib/plans.ts`).
 */
export const MAX_FILE_BYTES = 5 * 1024 * MB;

/** A theme file. 25 MB of images is ~34 MB as base64, plus the pages. */
export const MAX_THEME_FILE_BYTES = 40 * MB;

/** Every file in one reply to a dispute, together. Stripe takes 4.5 MB, and no more than a route does fits in one. */
export const MAX_EVIDENCE_BYTES = MAX_THROUGH_ROUTE_BYTES;
export const EVIDENCE_TYPES = ["application/pdf", "image/jpeg", "image/png"] as const;

/** A catalogue CSV, which goes through a route. */
export const MAX_CSV_BYTES = MAX_THROUGH_ROUTE_BYTES;

/** `5 GB`, `40 MB` — for a limit, which is always a round number. */
export function limitLabel(bytes: number): string {
  return bytes >= 1024 * MB ? `${Math.round(bytes / (1024 * MB))} GB` : `${Math.round(bytes / MB)} MB`;
}

/** Said beside every photo upload. */
export const PHOTO_LIMIT_TEXT = `PNG, JPG or WebP, up to ${limitLabel(MAX_PHOTO_BYTES)} each.`;

/** Said beside the agents' attach button. */
export const CHAT_FILES_TEXT =
  `Up to ${MAX_CHAT_PICTURES} pictures and ${MAX_CHAT_DOCUMENTS} documents a message. ${PHOTO_LIMIT_TEXT} ` +
  `PDF, Word, Excel, PowerPoint, CSV or text, up to ${limitLabel(MAX_CHAT_DOCUMENT_BYTES)} each.`;
