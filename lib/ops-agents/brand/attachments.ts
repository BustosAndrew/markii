import "server-only";

import type { FileUIPart, TextUIPart, UIMessage } from "ai";
import { badRequest } from "../../api";
import { ownImagePath } from "../../builder/theme-assets";
import { mapLimit } from "../../importer";
import { CHAT_DOCUMENT_TYPES } from "../../upload-limits";
import type { Owner } from "../documents/store";
import { DOCUMENT_CHARS, describeDocument, mentionDocument } from "../documents/tools";
import { smallPicture } from "./picture-files";

/**
 * What a merchant attaches to a message for the brand or Catalog agent: pictures
 * (D171) and documents (D176). The chat keeps where each one is; the model is
 * shown it only with the message it came in. Of a picture it is told the
 * address, so it can place it; of a document the id, so it can read on.
 */

const ATTACHED_EDGE = 768;

const DOCUMENT_TYPES = new Set(Object.values(CHAT_DOCUMENT_TYPES).map((t) => t.mediaType));
export const isDocument = (part: { type: string; mediaType?: string }) => part.type === "file" && DOCUMENT_TYPES.has(part.mediaType ?? "");

/**
 * Only a picture uploaded by this organization: the address comes from the browser.
 * A document has no address, and its id opens nothing but the sender's own.
 */
export function assertOwnAttachments(parts: { type: string; url?: string; mediaType?: string }[], orgId: string): void {
  for (const part of parts) {
    if (part.type === "file" && !isDocument(part) && !ownImagePath(part.url ?? "", orgId)) {
      throw badRequest("Attach a picture by uploading it here first.", { reason: "outside_picture" });
    }
  }
}

const describe = (part: FileUIPart, n: number) =>
  `Picture ${n}${part.filename ? ` (${JSON.stringify(part.filename)})` : ""}, uploaded to this store by the merchant: ${part.url}`;

/**
 * The conversation as the model gets it. Earlier pictures and documents become a line
 * of text: sent again they would cost the same at every message. With `canReopen` the
 * agent has `look_at_picture` for one that matters.
 */
export async function withAttachmentsForModel(
  messages: UIMessage[],
  owner: Owner,
  canReopen: boolean,
  load: (url: string, edge: number) => Promise<{ jpeg: Buffer } | null> = smallPicture,
): Promise<UIMessage[]> {
  const newest = messages.findLastIndex((m) => m.role === "user");
  return Promise.all(
    messages.map(async (message, index) => {
      if (message.role !== "user" || !message.parts.some((p) => p.type === "file")) return message;
      const files = message.parts.filter((p): p is FileUIPart => p.type === "file" && !isDocument(p));
      const documents = message.parts.filter((p): p is FileUIPart => isDocument(p));
      // Several share the room one would have.
      const read =
        index === newest
          ? await Promise.all(documents.map((d, i) => describeDocument(owner, d, i + 1, Math.floor(DOCUMENT_CHARS / documents.length))))
          : documents.map((d, i) => mentionDocument(d, i + 1));
      const shown = index === newest ? await mapLimit(files, 3, (f) => load(f.url, ATTACHED_EDGE)) : [];
      const pictures = files.flatMap((file, i): (TextUIPart | FileUIPart)[] => {
        const picture = shown[i];
        const text = describe(file, i + 1);
        if (picture) return [{ type: "text", text }, { type: "file", mediaType: "image/jpeg", url: `data:image/jpeg;base64,${picture.jpeg.toString("base64")}` }];
        return [{ type: "text", text: index === newest ? `${text} (it could not be opened to show you)` : `${text} (not shown again${canReopen ? "; look_at_picture opens it" : ""})` }];
      });
      // The merchant's words first: they say what the files are for.
      return { ...message, parts: [...message.parts.filter((p) => p.type !== "file"), ...pictures, ...read.map((text): TextUIPart => ({ type: "text", text }))] };
    }),
  );
}
