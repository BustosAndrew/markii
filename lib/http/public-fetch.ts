import { lookup } from "node:dns";
import { isIP, type LookupFunction } from "node:net";
import { Agent, fetch } from "undici";
import { isPublicAddress } from "./public-address";

/**
 * `fetch` for an address somebody typed (the importer, §5), which can only ever
 * connect to the public internet.
 *
 * **The address checked is the address connected to** (D127). Checking a name and
 * then handing it to an ordinary `fetch` looks it up twice, and whoever runs
 * that domain can answer differently the second time: a public address for the
 * check, `127.0.0.1` for the connection. Here the check is the connection's own
 * lookup, so there is no second answer.
 */
const lookupPublic: LookupFunction = (host, options, callback) => {
  lookup(host, { ...options, all: true }, (error, addresses) => {
    if (error) return callback(error, "");
    // One private address refuses them all: which one is used is not ours to choose.
    if (!addresses.length || !addresses.every((a) => isPublicAddress(a.address))) {
      return callback(new Error(`refusing to connect to a private address for "${host}"`), "");
    }
    if (options.all) return callback(null, addresses);
    callback(null, addresses[0].address, addresses[0].family);
  });
};

const agent = new Agent({ connect: { lookup: lookupPublic } });

/**
 * `redirect` is always `manual`, so the caller decides about every hop, and `signal` is the time limit.
 *
 * It is undici's own `fetch` because the built-in one is a different version of
 * undici, and is not made to take another's agent.
 */
export async function publicFetch(
  url: string,
  init: { headers: Record<string, string>; redirect: "manual"; signal: AbortSignal },
): Promise<Response> {
  // An address written as numbers is never looked up, so nothing above would see it.
  const host = new URL(url).hostname.replace(/^\[|\]$/g, "");
  if (isIP(host) && !isPublicAddress(host)) throw new Error(`refusing to connect to ${host}`);
  const res = await fetch(url, { ...init, signal: init.signal, dispatcher: agent });
  return res as unknown as Response;
}
