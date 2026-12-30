import "server-only";

import type { FileUIPart, TextUIPart, UIMessage } from "ai";
import { badRequest } from "../../api";
import { ownImagePath } from "../../builder/theme-assets";
import { mapLimit } from "../../importer";
import { smallPicture } from "./picture-files";

/**
 * Pictures a merchant attaches to a message (D171). The chat keeps each one's
 * address; the model is shown the picture only with the message it came in, and
 * is told the address so it can place it.
 */

const ATTACHED_EDGE = 768;

/** Only a picture uploaded by this organization: the address comes from the browser. */
export function assertOwnAttachments(parts: { type: string; url?: string }[], orgId: string): void {
  for (const part of parts) {
    if (part.type === "file" && !ownImagePath(part.url ?? "", orgId)) {
      throw badRequest("Attach a picture by uploading it here first.", { reason: "outside_picture" });
    }
  }
}

const describe = (part: FileUIPart, n: number) =>
  `Picture ${n}${part.filename ? ` (${JSON.stringify(part.filename)})` : ""}, uploaded to this store by the merchant: ${part.url}`;

/**
 * The conversation as the model gets it. Earlier pictures become a line of text:
 * sent again they would cost the same at every message. With `canReopen` the
 * agent has `look_at_picture` for one that matters.
 */
export async function withPicturesForModel(
  messages: UIMessage[],
  canReopen: boolean,
  load: (url: string, edge: number) => Promise<{ jpeg: Buffer } | null> = smallPicture,
): Promise<UIMessage[]> {
  const newest = messages.findLastIndex((m) => m.role === "user");
  return Promise.all(
    messages.map(async (message, index) => {
      if (message.role !== "user" || !message.parts.some((p) => p.type === "file")) return message;
      const files = message.parts.filter((p): p is FileUIPart => p.type === "file");
      const shown = index === newest ? await mapLimit(files, 3, (f) => load(f.url, ATTACHED_EDGE)) : [];
      const pictures = files.flatMap((file, i): (TextUIPart | FileUIPart)[] => {
        const picture = shown[i];
        const text = describe(file, i + 1);
        if (picture) return [{ type: "text", text }, { type: "file", mediaType: "image/jpeg", url: `data:image/jpeg;base64,${picture.jpeg.toString("base64")}` }];
        return [{ type: "text", text: index === newest ? `${text} (it could not be opened to show you)` : `${text} (not shown again${canReopen ? "; look_at_picture opens it" : ""})` }];
      });
      // The merchant's words first: they say what the pictures are for.
      return { ...message, parts: [...message.parts.filter((p) => p.type !== "file"), ...pictures] };
    }),
  );
}
