import { posix } from "node:path";
import { unzip } from "../../zip";
import { PictureList, pictureFinder, type DocumentPicture } from "./pictures";
import { walkXml } from "./xml";

/**
 * The words in a Word, PowerPoint or Excel file: a zip of XML documents. Layout
 * is dropped; what stays is what an agent needs to work from: headings, lists,
 * tables, links, and a numbered mark where each picture is.
 */

/** Only the text is unpacked. A picture is, one at a time, when it is asked for. */
const MAX_UNPACKED_BYTES = 80 * 1024 * 1024;
/** Past this column a sheet is holding something other than a list. */
const MAX_COLUMNS = 200;
/** Pictures placed on one sheet, past which it is not a list of products. */
const MAX_ON_SHEET = 2_000;

type Parts = Map<string, Buffer>;
const partsOf = (bytes: Uint8Array): Parts => unzip(bytes, { only: (p) => /\.(xml|rels)$/i.test(p), maxBytes: MAX_UNPACKED_BYTES });
const read = (parts: Parts, path: string) => parts.get(path)?.toString("utf8") ?? null;

/** What a part links to, by the id it uses: other parts as paths, web links as they are. */
function relationsOf(parts: Parts, path: string): Map<string, string> {
  const found = new Map<string, string>();
  const folder = posix.dirname(path);
  walkXml(read(parts, posix.join(folder, "_rels", `${posix.basename(path)}.rels`)) ?? "", {
    open(name, attr) {
      const [id, target] = [attr("Id"), attr("Target")];
      if (name !== "Relationship" || !id || !target) return;
      const outside = attr("TargetMode") === "External";
      found.set(id, outside ? target : target.startsWith("/") ? target.slice(1) : posix.join(folder, target));
    },
  });
  return found;
}

/** The main part of the file, which its own index names. Word calls it `word/document.xml`, but does not have to. */
function mainPart(parts: Parts, usual: string): string {
  if (parts.has(usual)) return usual;
  let found = usual;
  walkXml(read(parts, "_rels/.rels") ?? "", {
    open(name, attr) {
      if (name === "Relationship" && attr("Type")?.endsWith("/officeDocument")) found = (attr("Target") ?? usual).replace(/^\//, "");
    },
  });
  return found;
}

export const tableRow = (cells: string[]) => cells.map((c) => c.replace(/\s+/g, " ").trim()).join(" | ").replace(/( \| *)+$/, "");

/** By a style's id: how deep a heading it is, or that it is a list. */
type Styles = Map<string, number | "list">;
type Paragraph = { text: string; heading: number; list: boolean };

/** Text of a Word document or one slide: both name their paragraphs, words and tables alike. */
function flowingText(xml: string, styles: Styles, links: Map<string, string>, pictures: PictureList): string {
  const lines: string[] = [];
  const paragraphs: Paragraph[] = [];
  const cells: string[][] = [];
  const rows: string[][][] = [];
  const open: (string | null)[] = [];
  let inText = false;
  let inProperties = 0;
  /** The same text box again, for software too old for the first one. */
  let inFallback = 0;
  let title = false;
  const add = (s: string) => {
    const p = paragraphs.at(-1);
    if (p) p.text += s;
  };
  const line = (s: string) => (cells.at(-1) ?? lines).push(s);
  // On a slide a picture stands by itself; in Word it is part of a paragraph.
  const picture = pictureFinder(links, pictures, (mark) => (paragraphs.length ? add(` ${mark} `) : line(mark)));

  walkXml(xml, {
    open(name, attr) {
      if (name === "Fallback") inFallback++;
      if (inFallback) return;
      picture.open(name, attr);
      if (name === "p") paragraphs.push({ text: "", heading: title ? 1 : 0, list: false });
      else if (name === "pPr") inProperties++;
      else if (name === "t") inText = true;
      else if (name === "ph") title = /^(ctrT|t)itle$/.test(attr("type") ?? "");
      else if (name === "pStyle") {
        const p = paragraphs.at(-1);
        const style = styles.get(attr("val") ?? "");
        if (p && style === "list") p.list = true;
        else if (p && typeof style === "number") p.heading = style;
      } else if (name === "numPr") {
        const p = paragraphs.at(-1);
        if (p) p.list = true;
      } else if (name === "tab") {
        if (!inProperties) add(" ");
      } else if (name === "br" || name === "cr") add("\n");
      else if (name === "noBreakHyphen") add("-");
      else if (name === "hyperlink") open.push(links.get(attr("r:id") ?? "") ?? null);
      else if (name === "tbl") rows.push([]);
      else if (name === "tr") rows.at(-1)?.push([]);
      else if (name === "tc") cells.push([]);
    },
    text(s) {
      if (inText && !inFallback) add(s);
    },
    close(name) {
      if (name === "Fallback") inFallback--;
      if (inFallback) return;
      picture.close(name);
      if (name === "t") inText = false;
      else if (name === "pPr") inProperties--;
      else if (name === "sp") title = false;
      else if (name === "hyperlink") {
        const to = open.pop();
        if (to && /^(https?|mailto|tel):/i.test(to) && !paragraphs.at(-1)?.text.includes(to.replace(/^mailto:|^tel:/i, ""))) add(` (${to})`);
      } else if (name === "p") {
        const p = paragraphs.pop();
        const text = p?.text.replace(/[^\S\n]+/g, " ").trim();
        if (p && text) line(p.heading ? `${"#".repeat(p.heading)} ${text}` : p.list ? `- ${text}` : text);
      } else if (name === "tc") {
        const cell = cells.pop() ?? [];
        rows.at(-1)?.at(-1)?.push(cell.join(" "));
      } else if (name === "tbl") {
        for (const row of rows.pop() ?? []) {
          const text = tableRow(row);
          if (text) line(text);
        }
      }
    },
  });
  return lines.join("\n");
}

/** Which styles are headings or lists. The id is in the language Word was in; the name inside the style never is. */
function namedStyles(xml: string): Styles {
  const found: Styles = new Map();
  let id: string | null = null;
  walkXml(xml, {
    open(name, attr) {
      if (name === "style") id = attr("styleId");
      else if (name === "name" && id) {
        const kind = /^(?:heading ([1-6])|(title)|list (?:bullet|number|paragraph).*)$/i.exec(attr("val") ?? "");
        if (kind) found.set(id, kind[1] ? Number(kind[1]) : kind[2] ? 1 : "list");
      }
    },
    close(name) {
      if (name === "style") id = null;
    },
  });
  return found;
}

export function wordText(bytes: Uint8Array): { text: string; pictures: DocumentPicture[] } {
  const parts = partsOf(bytes);
  const main = mainPart(parts, "word/document.xml");
  const xml = read(parts, main);
  if (xml === null) throw new Error("No document inside");
  const pictures = new PictureList();
  const links = relationsOf(parts, main);
  const text = flowingText(xml, namedStyles(read(parts, posix.join(posix.dirname(main), "styles.xml")) ?? ""), links, pictures);
  // Page numbers and the like are left out, but a logo is often only here.
  const edges = [...new Set(links.values())]
    .filter((path) => /(header|footer)\d*\.xml$/i.test(path))
    .map((path) => flowingText(read(parts, path) ?? "", new Map(), relationsOf(parts, path), pictures))
    .filter((t) => t.includes("[picture "));
  return { text: [text, ...new Set(edges)].filter(Boolean).join("\n\n[At the top or bottom of its pages]\n"), pictures: pictures.all };
}

/** Each slide's words, in the order they are shown. */
export function slideTexts(bytes: Uint8Array): { slides: string[]; pictures: DocumentPicture[] } {
  const parts = partsOf(bytes);
  const main = mainPart(parts, "ppt/presentation.xml");
  const xml = read(parts, main);
  if (xml === null) throw new Error("No presentation inside");
  const targets = relationsOf(parts, main);
  const slides: string[] = [];
  const pictures = new PictureList();
  /** A file made to be awkward could name one slide a million times. */
  const taken = new Set<string>();
  walkXml(xml, {
    open(name, attr) {
      const path = name === "sldId" ? targets.get(attr("r:id") ?? "") : undefined;
      if (!path || taken.has(path)) return;
      taken.add(path);
      slides.push(flowingText(read(parts, path) ?? "", new Map(), relationsOf(parts, path), pictures));
    },
  });
  return { slides, pictures: pictures.all };
}

type NumberKind = "plain" | "percent" | "date";
const BUILT_IN: Record<number, NumberKind> = { 9: "percent", 10: "percent" };
for (const id of [14, 15, 16, 17, 18, 19, 20, 21, 22, 45, 46, 47]) BUILT_IN[id] = "date";

/** What a cell's format says its number is. A date is stored as a count of days, and 25% as 0.25. */
function numberKinds(xml: string): NumberKind[] {
  const custom = new Map<number, NumberKind>();
  const kinds: NumberKind[] = [];
  let inCells = false;
  walkXml(xml, {
    open(name, attr) {
      if (name === "numFmt") {
        const code = (attr("formatCode") ?? "").replace(/"[^"]*"|\\.|\[[^\]]*\]|_./g, "");
        custom.set(Number(attr("numFmtId")), code.includes("%") ? "percent" : /[ymdhs]/i.test(code) && !/general/i.test(code) ? "date" : "plain");
      } else if (name === "cellXfs") inCells = true;
      else if (name === "xf" && inCells) {
        const id = Number(attr("numFmtId") ?? 0);
        kinds.push(custom.get(id) ?? BUILT_IN[id] ?? "plain");
      }
    },
    close(name) {
      if (name === "cellXfs") inCells = false;
    },
  });
  return kinds;
}

const DAY_MS = 86_400_000;

function numberText(raw: string, kind: NumberKind, from1904: boolean): string {
  const n = Number(raw);
  if (!Number.isFinite(n) || raw.trim() === "") return raw;
  // 19.989999999999998 is how a computer keeps 19.99.
  if (kind === "percent") return `${Number((n * 100).toPrecision(12))}%`;
  if (kind === "plain") return String(Number(n.toPrecision(15)));
  const at = new Date(Math.round((Date.UTC(1899, 11, 30) + (n + (from1904 ? 1462 : 0)) * DAY_MS) / 1000) * 1000);
  if (Number.isNaN(at.getTime())) return raw;
  const [day, time] = at.toISOString().slice(0, 16).split("T");
  return n < 1 ? time : n % 1 === 0 ? day : `${day} ${time}`;
}

const columnOf = (ref: string) => [...(/^[A-Z]{1,3}/.exec(ref)?.[0] ?? "")].reduce((n, c) => n * 26 + c.charCodeAt(0) - 64, 0) - 1;

/** 12,700 of the units a drawing is measured in make a point, which rows are measured in. */
const PER_POINT = 12_700;
const DEFAULT_ROW_POINTS = 15;

/** Where a picture lies over a sheet: its top edge in a row, and its bottom edge in another or its height. */
type Floating = { mark: string; row: number | null; offset: number; endRow: number | null; endOffset: number; height: number };

/** The pictures lying over a sheet, from the drawing it names. */
function floatingPictures(parts: Parts, sheet: string, xml: string, pictures: PictureList): Floating[] {
  const links = relationsOf(parts, sheet);
  const found: Floating[] = [];
  let drawn = false;
  walkXml(xml, {
    open(name, attr) {
      // A sheet has one drawing, which holds all its pictures.
      const path = name === "drawing" && !drawn ? links.get(attr("r:id") ?? "") : undefined;
      if (!path) return;
      drawn = true;
      let at: Omit<Floating, "mark"> = { row: null, offset: 0, endRow: null, endOffset: 0, height: 0 };
      let corner: "from" | "to" | null = null;
      let reading = "";
      let inFallback = 0;
      const picture = pictureFinder(relationsOf(parts, path), pictures, (mark) => {
        if (found.length < MAX_ON_SHEET) found.push({ mark, ...at });
      });
      walkXml(read(parts, path) ?? "", {
        open(tag, value) {
          if (tag === "Fallback") inFallback++;
          if (inFallback) return;
          picture.open(tag, value);
          if (/Anchor$/.test(tag)) at = { row: null, offset: 0, endRow: null, endOffset: 0, height: 0 };
          else if (tag === "from" || tag === "to") corner = tag;
          // The anchor's own size comes first; a picture inside it has one of the same name.
          else if (tag === "ext" && !at.height) at.height = Number(value("cy")) || 0;
          else if (corner) reading = tag;
        },
        text(s) {
          if (!corner || !reading) return;
          const n = Number(s) || 0;
          if (reading === "row") at[corner === "from" ? "row" : "endRow"] = n;
          else if (reading === "rowOff") at[corner === "from" ? "offset" : "endOffset"] = n;
        },
        close(tag) {
          if (tag === "Fallback") inFallback--;
          if (inFallback) return;
          picture.close(tag);
          if (tag === corner) corner = null;
          reading = "";
        },
      });
    },
  });
  return found;
}

/**
 * The row a picture is beside: the one its middle is in. Its top edge is often a
 * little above the row it was put next to, which would give one product the
 * photo of the next.
 */
function middleRow(p: Floating, points: (row: number) => number): number | null {
  if (p.row === null) return null;
  const size = (row: number) => points(row) * PER_POINT;
  let height = p.height;
  if (p.endRow !== null) {
    if (p.endRow - p.row > 2_000) return p.row;
    height = p.endOffset - p.offset;
    for (let r = p.row; r < p.endRow; r++) height += size(r);
  }
  let left = p.offset + height / 2;
  for (let r = p.row; r < p.row + 2_000; r++) {
    if (left < size(r)) return r;
    left -= size(r);
  }
  return p.row;
}

/**
 * Pictures placed inside a cell, by the number the cell carries. The cell itself
 * says `#VALUE!`, for software too old to know them, and the way to the picture
 * goes through four lists.
 */
function cellPictures(parts: Parts, folder: string): (vm: string | null) => string | undefined {
  const rich = posix.join(folder, "richData");
  const list = (path: string, tag: string, pick: (attr: (name: string) => string | null) => string | null) => {
    const found: string[] = [];
    walkXml(read(parts, path) ?? "", { open: (name, attr) => void (name === tag && found.push(pick(attr) ?? "")) });
    return found;
  };
  const links = relationsOf(parts, posix.join(rich, "richValueRel.xml"));
  if (!links.size) return () => undefined;
  const files = list(posix.join(rich, "richValueRel.xml"), "rel", (attr) => links.get(attr("r:id") ?? "") ?? null);
  const kinds = list(posix.join(rich, "rdrichvaluestructure.xml"), "s", (attr) => attr("t"));
  const metadata = posix.join(folder, "metadata.xml");
  const values = list(metadata, "rvb", (attr) => attr("i"));
  const cells: number[] = [];
  let inCells = false;
  walkXml(read(parts, metadata) ?? "", {
    open(name, attr) {
      if (name === "valueMetadata") inCells = true;
      else if (name === "rc" && inCells) cells.push(Number(attr("v")));
    },
    close(name) {
      if (name === "valueMetadata") inCells = false;
    },
  });
  /** Each value's first entry, which for a picture is its place in `files`. */
  const firsts: (number | null)[] = [];
  let reading = false;
  let isPicture = false;
  walkXml(read(parts, posix.join(rich, "rdrichvalue.xml")) ?? "", {
    open(name, attr) {
      if (name === "rv") {
        firsts.push(null);
        isPicture = kinds[Number(attr("s"))] === "_localImage";
      } else if (name === "v") reading = isPicture && firsts.at(-1) === null;
    },
    text(s) {
      if (reading) firsts[firsts.length - 1] = Number(s);
    },
    close(name) {
      if (name === "v") reading = false;
    },
  });
  return (vm) => files[firsts[Number(values[cells[Number(vm) - 1]])] ?? -1];
}

type SheetPictures = { list: PictureList; inCell: (vm: string | null) => string | undefined; floating: Floating[] };

function sheetText(xml: string, shared: string[], kinds: NumberKind[], from1904: boolean, pictures: SheetPictures): string {
  const lines: { row: number; text: string }[] = [];
  /** Only the rows that are not the usual height, in points. */
  const heights = new Map<number, number>();
  let usualHeight = DEFAULT_ROW_POINTS;
  let at = -1;
  let row: string[] = [];
  let column = -1;
  let type = "";
  let kind: NumberKind = "plain";
  let value = "";
  let reading = false;
  walkXml(xml, {
    open(name, attr) {
      if (name === "sheetFormatPr") usualHeight = Number(attr("defaultRowHeight")) || DEFAULT_ROW_POINTS;
      else if (name === "row") {
        row = [];
        column = -1;
        at = Number(attr("r")) - 1 >= 0 ? Number(attr("r")) - 1 : at + 1;
        const height = attr("hidden") === "1" ? 0 : Number(attr("ht") ?? NaN);
        if (Number.isFinite(height)) heights.set(at, height);
      } else if (name === "c") {
        const ref = attr("r");
        column = ref ? columnOf(ref) : column + 1;
        type = attr("t") ?? "n";
        kind = kinds[Number(attr("s") ?? 0)] ?? "plain";
        value = "";
        const picture = type === "e" ? pictures.inCell(attr("vm")) : undefined;
        if (picture) {
          type = "picture";
          value = pictures.list.mark(picture);
        }
      } else if (name === "v" || name === "t") reading = type !== "picture";
    },
    text(s) {
      if (reading) value += s;
    },
    close(name) {
      if (name === "v" || name === "t") reading = false;
      else if (name === "c" && value !== "" && column >= 0 && column < MAX_COLUMNS) {
        while (row.length < column) row.push("");
        row[column] =
          type === "s" ? (shared[Number(value)] ?? "") : type === "b" ? (value === "1" ? "TRUE" : "FALSE") : type === "n" ? numberText(value, kind, from1904) : value;
      } else if (name === "row") {
        const text = tableRow(row);
        if (text) lines.push({ row: at, text });
      }
    },
  });
  const beside = new Map<number, string[]>();
  for (const p of pictures.floating) {
    const row = middleRow(p, (r) => heights.get(r) ?? usualHeight) ?? Infinity;
    const marks = beside.get(row);
    if (marks) marks.push(p.mark);
    else beside.set(row, [p.mark]);
  }
  for (const line of lines) {
    const marks = beside.get(line.row);
    if (marks) line.text += ` | ${marks.join(" ")}`;
    beside.delete(line.row);
  }
  // Beside no words at all, such as a logo above the list.
  for (const [row, marks] of beside) lines.push({ row, text: marks.join(" ") });
  if (beside.size) lines.sort((a, b) => (a.row === b.row ? 0 : a.row - b.row));
  return lines.map((l) => l.text).join("\n");
}

/** Each sheet a person sees when they open the workbook, and the names of those they hid. */
export function workbookSheets(bytes: Uint8Array): { sheets: { name: string; text: string }[]; hidden: string[]; pictures: DocumentPicture[] } {
  const parts = partsOf(bytes);
  const main = mainPart(parts, "xl/workbook.xml");
  const xml = read(parts, main);
  if (xml === null) throw new Error("No workbook inside");
  const folder = posix.dirname(main);

  const shared: string[] = [];
  let reading = false;
  let phonetic = 0;
  walkXml(read(parts, posix.join(folder, "sharedStrings.xml")) ?? "", {
    open(name) {
      if (name === "si") shared.push("");
      else if (name === "rPh") phonetic++;
      else if (name === "t") reading = !phonetic;
    },
    text(s) {
      if (reading && shared.length) shared[shared.length - 1] += s;
    },
    close(name) {
      if (name === "t") reading = false;
      else if (name === "rPh") phonetic--;
    },
  });

  const kinds = numberKinds(read(parts, posix.join(folder, "styles.xml")) ?? "");
  const targets = relationsOf(parts, main);
  const sheets: { name: string; path: string }[] = [];
  const hidden: string[] = [];
  let from1904 = false;
  walkXml(xml, {
    open(name, attr) {
      if (name === "workbookPr") from1904 = /^(1|true)$/.test(attr("date1904") ?? "");
      if (name !== "sheet") return;
      const title = attr("name") ?? `Sheet ${sheets.length + 1}`;
      const path = targets.get(attr("r:id") ?? "");
      if ((attr("state") ?? "visible") !== "visible") hidden.push(title);
      else if (path && !sheets.some((s) => s.path === path)) sheets.push({ name: title, path });
    },
  });
  const list = new PictureList();
  const inCell = cellPictures(parts, folder);
  const readSheet = ({ name, path }: { name: string; path: string }) => {
    const sheet = read(parts, path) ?? "";
    return { name, text: sheetText(sheet, shared, kinds, from1904, { list, inCell, floating: floatingPictures(parts, path, sheet, list) }) };
  };
  return { sheets: sheets.map(readSheet), hidden, pictures: list.all };
}
