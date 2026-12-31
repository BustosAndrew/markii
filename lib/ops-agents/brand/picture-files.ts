import "server-only";

import sharp, { type OverlayOptions } from "sharp";
import { loadForPage } from "../../builder/screenshot";
import { sniffType } from "../../builder/theme-assets";
import { mapLimit } from "../../importer";
import { MAX_PHOTO_BYTES } from "../../upload-limits";
import type { Crop } from "../documents/pictures";

/**
 * Pictures made small enough to show a model (D171). A photo from a phone would
 * cost several thousand tokens at every step of a turn; these cost under 1,100.
 */

const LOAD_TIMEOUT_MS = 10_000;
/** A small file can unpack into an enormous picture. */
const MAX_PIXELS = 60_000_000;
const BACKGROUND = "#e5e5e5";

export type SmallPicture = { jpeg: Buffer; width: number; height: number };

const starts = (bytes: Uint8Array, text: string) => Buffer.from(bytes.subarray(0, text.length)).toString("latin1") === text;
/** By its first bytes. Beyond what a store takes, only what Office also keeps pictures as. */
const canOpen = (bytes: Uint8Array) => !!sniffType(bytes) || ["GIF8", "II*\0", "MM\0*"].some((s) => starts(bytes, s));

/** The picture the right way up and without what was cut off it, with the size it then has. Null when it is not one. */
async function upright(bytes: Uint8Array, crop?: Crop) {
  if (!canOpen(bytes)) return null;
  // The size once upright: a phone stores a tall photo sideways with a note saying so.
  const { autoOrient, format, hasAlpha } = await sharp(bytes, { limitInputPixels: MAX_PIXELS }).metadata();
  let { width, height } = autoOrient;
  let image = sharp(bytes, { limitInputPixels: MAX_PIXELS }).rotate();
  if (crop) {
    const left = Math.round(width * crop.left);
    const top = Math.round(height * crop.top);
    width = Math.round(width * (1 - crop.right)) - left;
    height = Math.round(height * (1 - crop.bottom)) - top;
    if (width < 1 || height < 1) return null;
    image = image.extract({ left, top, width, height });
  }
  return { image, width, height, format, hasAlpha };
}

/** A picture no larger than `edge` on its long side, or null when it cannot be opened. */
export async function shrink(bytes: Uint8Array, edge: number, crop?: Crop): Promise<SmallPicture | null> {
  const got = await upright(bytes, crop);
  if (!got) return null;
  const jpeg = await got.image
    .resize({ width: edge, height: edge, fit: "inside", withoutEnlargement: true })
    .flatten({ background: BACKGROUND })
    .jpeg({ quality: 80 })
    .toBuffer();
  return { jpeg, width: got.width, height: got.height };
}

/** The same for the picture at a URL. */
export async function smallPicture(url: string, edge: number): Promise<SmallPicture | null> {
  try {
    const got = await loadForPage(url, "", LOAD_TIMEOUT_MS);
    return got.status === 200 && sniffType(got.body) ? await shrink(got.body, edge) : null;
  } catch {
    return null;
  }
}

/** Wider than any place in a store shows. */
const MAX_STORE_EDGE = 2_560;

/**
 * A picture from a document, made ready for the public store (D177). Always
 * written anew, so nothing hidden goes with it: the part that was cropped away,
 * or where a phone says it was taken.
 */
export async function storeReady(bytes: Uint8Array, crop?: Crop): Promise<{ bytes: Buffer; type: string; width: number; height: number } | null> {
  const got = await upright(bytes, crop);
  if (!got) return null;
  const image = got.image.resize({ width: MAX_STORE_EDGE, height: MAX_STORE_EDGE, fit: "inside", withoutEnlargement: true });
  // A logo or a drawing keeps its sharp edges and its clear background; a photo does not need to.
  const photo = !got.hasAlpha && (got.format === "jpeg" || got.format === "tiff");
  let type = photo ? "image/jpeg" : "image/png";
  let out = await (photo ? image.clone().jpeg({ quality: 90 }) : image.clone().png()).toBuffer({ resolveWithObject: true });
  if (out.data.byteLength > MAX_PHOTO_BYTES) {
    type = "image/webp";
    out = await image.clone().webp({ quality: 85 }).toBuffer({ resolveWithObject: true });
  }
  return out.data.byteLength > MAX_PHOTO_BYTES ? null : { bytes: out.data, type, width: out.info.width, height: out.info.height };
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

/** Up to twelve pictures in one, each with its number. One that cannot be opened leaves its place empty, and is null in `pictures`. */
export async function contactSheet(
  items: { n: number; open: (edge: number) => Promise<SmallPicture | null> }[],
): Promise<{ jpeg: Buffer; pictures: (SmallPicture | null)[] }> {
  const pictures = await mapLimit(items.slice(0, SHEET_SIZE), 6, (item) => item.open(CELL));
  const rows = Math.ceil(pictures.length / PER_ROW);
  const layers: OverlayOptions[] = [];
  for (const [i, picture] of pictures.entries()) {
    const left = (i % PER_ROW) * (CELL + GAP);
    const top = Math.floor(i / PER_ROW) * (CELL + GAP);
    if (picture) {
      const { data, info } = await sharp(picture.jpeg).toBuffer({ resolveWithObject: true });
      layers.push({ input: data, left: left + Math.floor((CELL - info.width) / 2), top: top + Math.floor((CELL - info.height) / 2) });
    }
    layers.push({ input: numberBadge(items[i].n), left, top });
  }
  const jpeg = await sharp({
    create: { width: PER_ROW * CELL + (PER_ROW - 1) * GAP, height: Math.max(1, rows) * (CELL + GAP) - GAP, channels: 3, background: "#ffffff" },
  })
    .composite(layers)
    .jpeg({ quality: 80 })
    .toBuffer();
  return { jpeg, pictures };
}
