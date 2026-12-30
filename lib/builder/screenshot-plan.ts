/**
 * How a page becomes a picture the brand agent can read (D170): which widths it
 * is shown at, and how a tall page is cut up. Pure, so the arithmetic is tested.
 *
 * A picture costs `ceil(w / 28) * ceil(h / 28)` tokens **on every step that
 * follows it**, out of the merchant's monthly allowance, so each one here stays
 * near 2,700. A whole long page in one picture would cost no more, but the model
 * would shrink it until the text could not be read.
 */

export const DEVICES = {
  desktop: { width: 1280, height: 800, scale: 0.7, columns: 1 },
  /** Phone pages are narrow and very long, so stretches of one stand side by side. */
  phone: { width: 390, height: 844, scale: 1, columns: 3 },
} as const;
export type Device = keyof typeof DEVICES;

const PATCH = 28;
export const pictureTokens = (width: number, height: number) => Math.ceil(width / PATCH) * Math.ceil(height / PATCH);

/** The most one picture may cost. */
export const MAX_PICTURE_TOKENS = 2_800;

/** Between stretches of a phone page, in output pixels. */
export const COLUMN_GAP = 24;
/** How tall one picture is, in output pixels. */
const PART_HEIGHT: Record<Device, number> = { desktop: 2_240, phone: 1_680 };

export type Clip = { x: number; y: number; width: number; height: number };
export type PagePlan = {
  part: number;
  parts: number;
  /** In page pixels, left to right in the picture. */
  clips: Clip[];
  /** Where in the page this part starts and ends, in page pixels. */
  from: number;
  to: number;
  width: number;
  height: number;
};

/** One part of a page `pageHeight` tall. A part past the end is the last one. */
export function planPage(device: Device, pageHeight: number, wanted: number): PagePlan {
  const { width, scale, columns } = DEVICES[device];
  const total = Math.max(1, Math.ceil(pageHeight));
  const stretch = Math.floor(PART_HEIGHT[device] / scale);
  const perPart = stretch * columns;
  const parts = Math.ceil(total / perPart);
  const part = Math.min(Math.max(1, Math.trunc(wanted)), parts);
  const from = (part - 1) * perPart;
  const to = Math.min(total, from + perPart);
  const clips: Clip[] = [];
  for (let y = from; y < to; y += stretch) clips.push({ x: 0, y, width, height: Math.min(stretch, to - y) });
  return {
    part,
    parts,
    clips,
    from,
    to,
    width: Math.round(width * scale) * clips.length + COLUMN_GAP * (clips.length - 1),
    height: Math.max(1, Math.round(clips[0].height * scale)),
  };
}

/** One block, as large as the budget allows and never enlarged. */
export function planBlock(box: { width: number; height: number }): { width: number; height: number } {
  let scale = Math.min(1, Math.sqrt((MAX_PICTURE_TOKENS * PATCH * PATCH) / (box.width * box.height)));
  // The budget counts whole patches, so the edges can put it just over.
  while (pictureTokens(box.width * scale, box.height * scale) > MAX_PICTURE_TOKENS) scale *= 0.98;
  return { width: Math.max(1, Math.round(box.width * scale)), height: Math.max(1, Math.round(box.height * scale)) };
}

/**
 * The address of a page inside a preview, or null when `path` would leave it.
 * The model writes `path`, so `..`, another host and a query are all refused here.
 */
export function pageInPreview(base: string, path: string): string | null {
  if (!/^\/(?!\/)[^\\?#]*$/.test(path)) return null;
  const root = new URL(base);
  let url: URL;
  try {
    url = new URL(`${root.origin}${root.pathname.replace(/\/$/, "")}${path === "/" ? "" : path}`);
  } catch {
    return null;
  }
  const inside = root.pathname.replace(/\/$/, "");
  return url.origin === root.origin && (url.pathname === inside || url.pathname.startsWith(`${inside}/`)) ? url.href : null;
}
