import { unzip } from "../../zip";
import type { XmlHandler } from "./xml";

/**
 * The pictures in a Word, PowerPoint or Excel file (D177). Each is a file of its
 * own inside the document, so the text can say `[picture 3]` where the third one
 * sits and the agent can ask for that one.
 */

/** What was cut off each side, as a share of the whole. Office only hides it: the file still holds the full picture. */
export type Crop = { left: number; top: number; right: number; bottom: number };
export type DocumentPicture = { path: string; crop?: Crop };

/** Kinds a browser cannot show, such as the drawings Office makes for itself, get a mark without a number. */
const OPENS = /\.(png|jpe?g|jpe|jfif|webp|gif|tiff?)$/i;
const MAX_PICTURES = 500;
/** One picture, unpacked. */
const MAX_PICTURE_BYTES = 40 * 1024 * 1024;

export const NO_NUMBER = "[picture]";

/** The pictures of one document, numbered from 1 in the order they are met. The same one twice keeps its number. */
export class PictureList {
  readonly all: DocumentPicture[] = [];
  private known = new Map<string, number>();

  mark(target: string | null | undefined, crop?: Crop): string {
    // A picture that is only linked to is an address, not a part of this file.
    if (!target || /^[a-z][a-z0-9+.-]*:/i.test(target) || !OPENS.test(target)) return NO_NUMBER;
    const cut = crop && (crop.left || crop.top || crop.right || crop.bottom) ? crop : undefined;
    const key = JSON.stringify([target, cut]);
    let n = this.known.get(key);
    if (!n) {
      if (this.all.length >= MAX_PICTURES) return NO_NUMBER;
      n = this.all.push(cut ? { path: target, crop: cut } : { path: target });
      this.known.set(key, n);
    }
    return `[picture ${n}]`;
  }
}

/** Thousandths of a percent. Below zero is empty space added around a picture, which hides nothing. */
const share = (raw: string | null) => Math.min(1, Math.max(0, (Number(raw) || 0) / 100_000));

/**
 * Finds the pictures as a document is read. What names one is always inside a
 * `blipFill`, with the crop after it; a picture used as a bullet is not.
 */
export function pictureFinder(links: Map<string, string>, pictures: PictureList, found: (mark: string) => void): Required<Pick<XmlHandler, "open" | "close">> {
  let inside = false;
  let target: string | undefined;
  let crop: Crop | undefined;
  return {
    open(name, attr) {
      if (name === "blipFill") {
        inside = true;
        target = crop = undefined;
      } else if (name === "blip" && inside) target = links.get(attr("embed") ?? "");
      else if (name === "srcRect" && inside) crop = { left: share(attr("l")), top: share(attr("t")), right: share(attr("r")), bottom: share(attr("b")) };
      // How older Word files hold one. Its crop is written another way, so a cropped one is not offered.
      else if (name === "imagedata") found(pictures.mark(["cropleft", "croptop", "cropright", "cropbottom"].some((c) => attr(c)) ? null : links.get(attr("r:id") ?? "")));
    },
    close(name) {
      if (name !== "blipFill" || !inside) return;
      inside = false;
      found(pictures.mark(target, crop));
    },
  };
}

/** One picture's own file, or null when the document does not hold it after all. */
export function pictureBytes(file: Uint8Array, picture: DocumentPicture): Uint8Array | null {
  return unzip(file, { only: (path) => path === picture.path, maxBytes: MAX_PICTURE_BYTES }).get(picture.path) ?? null;
}
