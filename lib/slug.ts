/**
 * Web addresses made from names (D125). Pure, so the server and the
 * create-a-website screen make the same one: they used to have a copy each.
 *
 * An address holds a–z, 0–9 and dashes. Accents come off ("Crème" is `creme`),
 * and a name in a script with no such letters leaves nothing. That is an empty
 * {@link slugPart}, and whoever asks says what to call the thing instead. It
 * used to be "item" for every one of them, so a store could hold only one
 * product, category or collection named in Japanese, Arabic or Russian.
 */

export const SLUG_MAX = 120;

/** Letters that are not an accented a–z, as they are usually written without it. */
const SPELLED: Record<string, string> = { ß: "ss", æ: "ae", œ: "oe", ø: "o", ł: "l", đ: "d", ð: "d", þ: "th", ı: "i" };

function plain(s: string): string {
  return s
    .toLowerCase()
    .normalize("NFKD")
    .replace(/\p{M}+/gu, "")
    .replace(/[ßæœøłđðþı]/g, (c) => SPELLED[c]);
}

function clip(slug: string, max: number): string {
  return slug.slice(0, max).replace(/-+$/, "");
}

/** What `s` leaves of an address, which may be nothing. */
export function slugPart(s: string, max = SLUG_MAX): string {
  return clip(
    plain(s)
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, ""),
    max,
  );
}

/** An address for `s`, or `fallback` when none of it can be written as one. */
export function slugify(s: string, fallback = "item"): string {
  return slugPart(s) || fallback;
}

/** False when letters were lost, so two different names can have the same address. */
export function slugSaysItAll(s: string): boolean {
  return !/[\p{L}\p{N}]/u.test(plain(s).replace(/[a-z0-9]/g, ""));
}

/** `base`, or `base-2`, `base-3`… : the first not in `taken`. */
export function freeSlug(base: string, taken: ReadonlySet<string>, max = SLUG_MAX): string {
  if (!taken.has(base)) return base;
  for (let n = 2; ; n++) {
    const candidate = `${clip(base, max - `-${n}`.length)}-${n}`;
    if (!taken.has(candidate)) return candidate;
  }
}
