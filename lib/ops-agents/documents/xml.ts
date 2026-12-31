/**
 * Reads the XML inside a Word, Excel or PowerPoint file, one tag at a time.
 *
 * A sheet can be tens of megabytes, which as a tree would be several times that
 * in memory. Every step moves forward through the text, so a file made to be
 * awkward costs no more time than an ordinary one of its size.
 */

export type XmlHandler = {
  /** `attr` takes `val` for one under any prefix, or `r:id` for exactly that. */
  open?(name: string, attr: (name: string) => string | null): void;
  close?(name: string): void;
  text?(text: string): void;
};

const NAMED: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'" };

export function decodeEntities(s: string): string {
  if (!s.includes("&")) return s;
  return s.replace(/&(?:#x([0-9a-f]{1,6})|#(\d{1,7})|(amp|lt|gt|quot|apos));/gi, (all, hex, dec, named) => {
    if (named) return NAMED[named.toLowerCase()];
    const code = hex ? parseInt(hex, 16) : parseInt(dec, 10);
    return code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : "";
  });
}

const local = (name: string) => name.slice(name.indexOf(":") + 1);

/** No tag Office writes comes near this. One that does is not worth searching. */
const LONGEST_TAG = 20_000;

function attributeOf(tag: string, wanted: string): string | null {
  if (tag.length > LONGEST_TAG) return null;
  for (const [, name, double, single] of tag.matchAll(/([\w:.-]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g)) {
    if (wanted.includes(":") ? name === wanted : local(name) === wanted) return decodeEntities(double ?? single);
  }
  return null;
}

/** Where the tag starting at `at` ends. A `>` inside quotes is part of a value. */
function endOfTag(xml: string, at: number): number {
  let quote = "";
  for (let i = at; i < xml.length; i++) {
    const c = xml[i];
    if (quote) {
      if (c === quote) quote = "";
    } else if (c === '"' || c === "'") quote = c;
    else if (c === ">") return i;
  }
  return -1;
}

export function walkXml(xml: string, on: XmlHandler): void {
  let at = 0;
  while (at < xml.length) {
    const start = xml.indexOf("<", at);
    if (start < 0) break;
    if (start > at) on.text?.(decodeEntities(xml.slice(at, start)));
    if (xml.startsWith("<!--", start)) {
      const end = xml.indexOf("-->", start);
      if (end < 0) return;
      at = end + 3;
      continue;
    }
    if (xml.startsWith("<![CDATA[", start)) {
      const end = xml.indexOf("]]>", start);
      if (end < 0) return;
      on.text?.(xml.slice(start + 9, end));
      at = end + 3;
      continue;
    }
    const end = endOfTag(xml, start + 1);
    if (end < 0) return;
    at = end + 1;
    const tag = xml.slice(start + 1, end);
    if (tag[0] === "?" || tag[0] === "!") continue;
    if (tag[0] === "/") {
      on.close?.(local(tag.slice(1).trim()));
      continue;
    }
    const name = local(/^[^\s/]+/.exec(tag)?.[0] ?? "");
    on.open?.(name, (wanted) => attributeOf(tag, wanted));
    if (tag.endsWith("/")) on.close?.(name);
  }
}
