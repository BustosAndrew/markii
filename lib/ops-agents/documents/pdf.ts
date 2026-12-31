import type { PDFDocumentProxy } from "unpdf/pdfjs";

/** The words of a PDF, page by page, and single pages of it as a PDF of their own. */

/** Long enough for a catalogue; a book is cut here and says so. */
export const MAX_PDF_PAGES = 300;

export class LockedPdf extends Error {}

export async function pdfPages(bytes: Uint8Array): Promise<{ pages: number; texts: string[] }> {
  // Loaded when a PDF comes, not with every chat.
  const { getDocumentProxy } = await import("unpdf");
  let doc: PDFDocumentProxy;
  try {
    // It takes the bytes over, so it gets its own.
    doc = await getDocumentProxy(new Uint8Array(bytes));
  } catch (e) {
    throw e instanceof Error && e.name === "PasswordException" ? new LockedPdf() : e;
  }
  try {
    const texts: string[] = [];
    for (let n = 1; n <= Math.min(doc.numPages, MAX_PDF_PAGES); n++) {
      const page = await doc.getPage(n);
      const { items } = await page.getTextContent();
      texts.push(items.map((i) => ("str" in i ? i.str + (i.hasEOL ? "\n" : "") : "")).join(""));
      page.cleanup();
    }
    return { pages: doc.numPages, texts };
  } finally {
    await doc.loadingTask.destroy();
  }
}

/** Pages `from` to `to` as a PDF, for a model to look at. Null when the PDF does not let its pages be taken out. */
export async function cutPages(bytes: Uint8Array, from: number, to: number): Promise<Uint8Array | null> {
  const { PDFDocument } = await import("pdf-lib");
  try {
    const whole = await PDFDocument.load(bytes, { updateMetadata: false });
    const part = await PDFDocument.create();
    const wanted = Array.from({ length: to - from + 1 }, (_, i) => from - 1 + i);
    for (const page of await part.copyPages(whole, wanted)) part.addPage(page);
    return await part.save();
  } catch {
    return null;
  }
}
