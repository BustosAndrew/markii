/** The most different searches kept for one store in a day, so junk from a bot cannot fill the table. */
export const TERMS_PER_DAY = 500;
const MAX_LENGTH = 80;

/**
 * A search as it is counted, or null for one that is not kept (D161). People paste
 * the wrong thing into search boxes: an email address, a phone, card or order
 * number. None of that is a product, so none of it is written down.
 */
export function searchTerm(query: string): string | null {
  const term = query.normalize("NFKC").toLowerCase().replace(/\s+/g, " ").trim();
  if (!term || term.length > MAX_LENGTH) return null;
  if (term.includes("@") || /https?:|www\./.test(term)) return null;
  if ((term.match(/\d/g)?.length ?? 0) >= 7) return null;
  return term;
}
