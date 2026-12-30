import "server-only";

import sharp, { type OverlayOptions } from "sharp";
import { loadForPage } from "../../builder/screenshot";
import { sniffType } from "../../builder/theme-assets";
import { mapLimit } from "../../importer";

/**
 * Pictures made small enough to show a model (D171). A photo from a phone would
 * cost several thousand tokens at every step of a turn; these cost under 1,100.
 */

const LOAD_TIMEOUT_MS = 10_000;
/** A small file can unpack into an enormous picture. */
const MAX_PIXELS = 60_000_000;
const BACKGROUND = "#e5e5e5";

const open = (bytes: Uint8Array) => sharp(bytes, { limitInputPixels: MAX_PIXELS }).rotate();

/** The picture at a URL, no larger than `edge` on its long side, or null when it cannot be opened. */
export async function smallPicture(url: string, edge: number): Promise<{ jpeg: Buffer; width: number; height: number } | null> {
  try {
    const got = await loadForPage(url, "", LOAD_TIMEOUT_MS);
    if (got.status !== 200 || !sniffType(got.body)) return null;
    // The size once upright: a phone stores a tall photo sideways with a note saying so.
    const { width, height } = (await sharp(got.body, { limitInputPixels: MAX_PIXELS }).metadata()).autoOrient;
    const jpeg = await open(got.body)
      .resize({ width: edge, height: edge, fit: "inside", withoutEnlargement: true })
      .flatten({ background: BACKGROUND })
      .jpeg({ quality: 80 })
      .toBuffer();
    return { jpeg, width, height };
  } catch {
    return null;
  }
}

const CELL = 240;
const GAP = 8;
const PER_ROW = 4;
export const SHEET_SIZE = 12;

/** Which bars of a digit are lit: top, top left, top right, middle, bottom left, bottom right, bottom. */
const DIGITS = ["1110111", "0010010", "1011101", "1011011", "0111010", "1101011", "1101111", "1010010", "1111111", "1111011"];
const BARS = [[2, 0, 10, 3], [0, 2, 3, 9], [11, 2, 3, 9], [2, 10, 10, 3], [0, 12, 3, 9], [11, 12, 3, 9], [2, 20, 10, 3]];

/** Drawn as bars because the server has no fonts to write a number with. */
function numberBadge(n: number): Buffer {
  const digits = String(n).split("").map(Number);
  const width = digits.length * 18 + 10;
  const bars = digits.flatMap((d, i) =>
    BARS.flatMap(([x, y, w, h], bar) => (DIGITS[d][bar] === "1" ? [`<rect x="${7 + i * 18 + x}" y="${5 + y}" width="${w}" height="${h}" fill="#fff"/>`] : [])),
  );
  return Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="33"><rect width="${width}" height="33" fill="#000"/>${bars.join("")}</svg>`);
}

/** Up to twelve pictures in one, numbered from `first`. One that cannot be opened leaves its place empty. */
export async function contactSheet(urls: string[], first: number): Promise<{ jpeg: Buffer; unopened: number[] }> {
  const pictures = await mapLimit(urls.slice(0, SHEET_SIZE), 6, (url) => smallPicture(url, CELL));
  const rows = Math.ceil(pictures.length / PER_ROW);
  const layers: OverlayOptions[] = [];
  const unopened: number[] = [];
  for (const [i, picture] of pictures.entries()) {
    const left = (i % PER_ROW) * (CELL + GAP);
    const top = Math.floor(i / PER_ROW) * (CELL + GAP);
    if (picture) {
      const { data, info } = await sharp(picture.jpeg).toBuffer({ resolveWithObject: true });
      layers.push({ input: data, left: left + Math.floor((CELL - info.width) / 2), top: top + Math.floor((CELL - info.height) / 2) });
    } else {
      unopened.push(first + i);
    }
    layers.push({ input: numberBadge(first + i), left, top });
  }
  const jpeg = await sharp({
    create: { width: PER_ROW * CELL + (PER_ROW - 1) * GAP, height: Math.max(1, rows) * (CELL + GAP) - GAP, channels: 3, background: "#ffffff" },
  })
    .composite(layers)
    .jpeg({ quality: 80 })
    .toBuffer();
  return { jpeg, unopened };
}
