import type { FeedChannel } from "../db";
import { invokeAction } from "./actions";
import { apiGet } from "./client";
import { callWhenLive } from "./planned";

export type { Channel, ChannelStatus, ChannelStore } from "../channels";
import type { Channel } from "../channels";

/**
 * ✅ LIVE — Channels (§10, D159, D160).
 *
 * `status` is worked out when asked and never stored: show it as it is.
 * `waiting` means it is set up and nobody has collected it yet, which is not an
 * error. `not_available` is something Markii does not do; never offer to connect it.
 */
const CHANNELS_API_LIVE = true;

export function listChannels(init?: RequestInit) {
  return callWhenLive(CHANNELS_API_LIVE, "API §10", () => apiGet<{ items: Channel[] }>("/api/channels", undefined, init));
}

/** Turn one store's product file on or off. Undoable. `url` is what the merchant gives the other site. */
export function setChannelFeed(body: { siteId: number; channel: FeedChannel; enabled: boolean }, init?: RequestInit) {
  return invokeAction<{ siteId: number; channel: FeedChannel; enabled: boolean; url: string | null }>("channels.setFeed", body, init);
}
