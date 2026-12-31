import { CHAT_DOCUMENT_TYPES } from "../../upload-limits";
import { slideTexts, workbookSheets, wordText } from "./office";
import { LockedPdf, MAX_PDF_PAGES, pdfPages } from "./pdf";
import { NO_NUMBER, type DocumentPicture } from "./pictures";
import { plainText, richText } from "./plain";

/**
 * An attached document as text an agent can read (D176).
 *
 * Read once, when it is attached, so the person hears at that moment that a file
 * is locked or empty instead of finding out from the agent's answer.
 */

/** Said to the person who attached it. */
export class UnreadableDocument extends Error {}

/** About 125,000 tokens: more than any agent should read, and bounded for storage. */
const MAX_TEXT_CHARS = 500_000;

export type ReadDocument = {
  /** "Word document", "PDF". */
  label: string;
  /** "12 pages", "3 sheets, 14 pictures", or null where there is nothing to count. */
  size: string | null;
  /** A PDF's pages, which can be looked at too. Null for everything else. */
  pdfPages: number | null;
  /** Those marked `[picture 1]` and on in the text. Always empty for a PDF, whose pages are looked at instead. */
  pictures: DocumentPicture[];
  /** "" for a PDF that is pictures of pages. */
  text: string;
};

const count = (n: number, one: string) => `${n} ${one}${n === 1 ? "" : "s"}`;
const numbered = (texts: string[], what: string) =>
  texts
    .map((t, i) => ({ t: t.trim(), n: i + 1 }))
    .filter(({ t }) => t)
    .map(({ t, n }) => `[${what} ${n}]\n${t}`)
    .join("\n\n");

/** Files of these kinds are asked for in a form that can be read. */
const OLDER: Record<string, string> = {
  doc: "Save it as a Word document (.docx) or a PDF and add that.",
  xls: "Save it as an Excel workbook (.xlsx) or a CSV and add that.",
  ppt: "Save it as a PowerPoint presentation (.pptx) or a PDF and add that.",
  pages: "Export it from Pages as a PDF or Word document and add that.",
  numbers: "Export it from Numbers as an Excel or CSV file and add that.",
  key: "Export it from Keynote as a PDF or PowerPoint file and add that.",
  odt: "Save it as a Word document (.docx) or a PDF and add that.",
  ods: "Save it as an Excel workbook (.xlsx) or a CSV and add that.",
  gdoc: "In Google Docs, choose File, then Download, and add the PDF or Word file.",
  gsheet: "In Google Sheets, choose File, then Download, and add the Excel or CSV file.",
};

export const extensionOf = (name: string) => (/\.([a-z0-9]{1,10})$/i.exec(name.trim())?.[1] ?? "").toLowerCase();

/** The kind of document a name says it is, or why it cannot be taken. */
export function documentKind(name: string): { extension: string } | { refusal: string } {
  const extension = extensionOf(name);
  if (Object.hasOwn(CHAT_DOCUMENT_TYPES, extension)) return { extension };
  return { refusal: OLDER[extension] ?? "The agent cannot read this kind of file. It takes PDF, Word, Excel, PowerPoint, CSV and text files, and PNG, JPG and WebP pictures." };
}

async function readAs(extension: string, bytes: Uint8Array): Promise<Partial<ReadDocument> & { text: string }> {
  switch (extension) {
    case "pdf": {
      const { pages, texts } = await pdfPages(bytes);
      const left = pages > MAX_PDF_PAGES ? `\n\n[Only the first ${MAX_PDF_PAGES} pages were read.]` : "";
      const text = numbered(texts, "Page");
      return { size: count(pages, "page"), pdfPages: pages, text: text && text + left };
    }
    case "docx":
      return wordText(bytes);
    case "pptx": {
      const { slides, pictures } = slideTexts(bytes);
      return { size: count(slides.length, "slide"), pictures, text: numbered(slides, "Slide") };
    }
    case "xlsx": {
      const { sheets, hidden, pictures } = workbookSheets(bytes);
      const text = sheets.filter((s) => s.text).map((s) => `[Sheet ${JSON.stringify(s.name)}]\n${s.text}`).join("\n\n");
      const left = hidden.length ? `\n\n[Hidden in the workbook and not read: ${hidden.map((h) => JSON.stringify(h)).join(", ")}.]` : "";
      return { size: count(sheets.length, "sheet"), pictures, text: text && text + left };
    }
    case "rtf":
      return { text: richText(new TextDecoder("latin1").decode(bytes)) };
    default:
      return { text: plainText(bytes) };
  }
}

export async function readDocument(extension: string, bytes: Uint8Array): Promise<ReadDocument> {
  let got: Awaited<ReturnType<typeof readAs>>;
  try {
    got = await readAs(extension, bytes);
  } catch (e) {
    if (e instanceof LockedPdf) throw new UnreadableDocument("This PDF needs a password to open. Save a copy without one and add that.");
    console.warn("[agents] a document could not be read", { extension, error: e });
    // An Office file with a password is not a zip any more, which looks the same as a damaged one.
    throw new UnreadableDocument("This file could not be read. It may be damaged, locked with a password, or not the kind its name says.");
  }
  // A null character cannot be stored or sent, and long gaps are paid for by the token.
  let text = got.text.replace(/\0/g, "").replace(/\r\n?/g, "\n").replace(/[^\S\n]{3,}/g, "  ").replace(/\n{3,}/g, "\n\n").trim();
  if (text.length > MAX_TEXT_CHARS) text = `${text.slice(0, MAX_TEXT_CHARS)}\n\n[The rest is too long and was not read.]`;
  const { pdfPages = null, pictures = [] } = got;
  if (!text.replaceAll(NO_NUMBER, "").trim() && !pdfPages) {
    throw new UnreadableDocument("There are no words or pictures to read in this file. If it is made of drawings or charts, save it as a PDF and add that.");
  }
  const size = [got.size, pictures.length ? count(pictures.length, "picture") : null].filter(Boolean).join(", ") || null;
  return { label: CHAT_DOCUMENT_TYPES[extension].label, size, pdfPages, pictures, text };
}
