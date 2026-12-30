import type { FileUIPart } from "ai";

/**
 * The first message to the brand agent, carried from "Build with AI" to the new
 * store's editor (D173). It stays in this tab and is read once: in the address
 * it would be in the browser's history, and sent again on every reload.
 */

export type StartMessage = { text: string; files: FileUIPart[] };

const keyFor = (siteId: number) => `markii:start:${siteId}`;

/** False when the browser keeps nothing, so the caller can say what to do instead. */
export function leaveStartMessage(siteId: number, message: StartMessage): boolean {
  try {
    window.sessionStorage.setItem(keyFor(siteId), JSON.stringify(message));
    return true;
  } catch {
    return false;
  }
}

export function takeStartMessage(siteId: number): StartMessage | null {
  try {
    const saved = window.sessionStorage.getItem(keyFor(siteId));
    window.sessionStorage.removeItem(keyFor(siteId));
    return saved ? (JSON.parse(saved) as StartMessage) : null;
  } catch {
    return null;
  }
}
