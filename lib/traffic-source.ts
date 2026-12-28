/**
 * Where a shopper came from (D161), worked out from the address they opened and
 * the page that linked to it.
 *
 * **Nothing is stored on the shopper's device and nobody is followed between
 * pages** (G7), so this is only known on the page they arrive at. A cart started
 * there is counted for that source; one started three pages later is "not known",
 * and the screens say so rather than guess.
 *
 * Pure and free of imports: it runs in the proxy.
 */

export type SourceKind = "assistant" | "search" | "social" | "listing" | "email" | "other";

export const SOURCES = {
  chatgpt: { name: "ChatGPT", kind: "assistant" },
  claude: { name: "Claude", kind: "assistant" },
  perplexity: { name: "Perplexity", kind: "assistant" },
  gemini: { name: "Gemini", kind: "assistant" },
  copilot: { name: "Microsoft Copilot", kind: "assistant" },
  agent: { name: "Another AI agent", kind: "assistant" },
  google: { name: "Google", kind: "search" },
  bing: { name: "Bing", kind: "search" },
  duckduckgo: { name: "DuckDuckGo", kind: "search" },
  yahoo: { name: "Yahoo", kind: "search" },
  microsoft_shopping: { name: "Microsoft Shopping", kind: "listing" },
  meta: { name: "Facebook and Instagram", kind: "social" },
  pinterest: { name: "Pinterest", kind: "social" },
  tiktok: { name: "TikTok", kind: "social" },
  youtube: { name: "YouTube", kind: "social" },
  reddit: { name: "Reddit", kind: "social" },
  x: { name: "X", kind: "social" },
  linkedin: { name: "LinkedIn", kind: "social" },
  email: { name: "Email", kind: "email" },
  other: { name: "Another website or campaign", kind: "other" },
} as const satisfies Record<string, { name: string; kind: SourceKind }>;

export type TrafficSource = keyof typeof SOURCES;

export const isTrafficSource = (v: string | null | undefined): v is TrafficSource => v != null && Object.hasOwn(SOURCES, v);

/** The request header `proxy.ts` sets, after deleting any copy a client sent. */
export const SOURCE_HEADER = "x-markii-source";
/** What the cart sends when the page was opened from another site: that site's host name and no more. */
export const REFERRER_HEADER = "x-markii-referrer";

/** A host name, or a `utm_source` written as one. The first that matches wins, so an assistant comes before its company. */
const HOSTS: [RegExp, TrafficSource][] = [
  [/(^|\.)(chatgpt|openai)\.com$/, "chatgpt"],
  [/(^|\.)(claude\.ai|claude\.com|anthropic\.com)$/, "claude"],
  [/(^|\.)perplexity\.ai$/, "perplexity"],
  [/^(gemini|bard)\.google\.com$/, "gemini"],
  [/^copilot\.(microsoft\.com|cloud\.microsoft)$/, "copilot"],
  [/(^|\.)google\.[a-z]{2,3}(\.[a-z]{2})?$/, "google"],
  [/(^|\.)bing\.com$/, "bing"],
  [/(^|\.)duckduckgo\.com$/, "duckduckgo"],
  [/(^|\.)yahoo\.[a-z]{2,3}(\.[a-z]{2})?$/, "yahoo"],
  [/(^|\.)(facebook|instagram|fb|threads)\.(com|net)$/, "meta"],
  [/(^|\.)(pinterest\.[a-z]{2,3}(\.[a-z]{2})?|pin\.it)$/, "pinterest"],
  [/(^|\.)tiktok\.com$/, "tiktok"],
  [/(^|\.)(youtube\.com|youtu\.be)$/, "youtube"],
  [/(^|\.)reddit\.com$/, "reddit"],
  [/(^|\.)(x\.com|twitter\.com|t\.co)$/, "x"],
  [/(^|\.)(linkedin\.com|lnkd\.in)$/, "linkedin"],
];

/** `utm_source` as people and their tools write it. */
const NAMES = new Map<string, TrafficSource>(Object.entries({
  chatgpt: "chatgpt",
  openai: "chatgpt",
  claude: "claude",
  perplexity: "perplexity",
  gemini: "gemini",
  copilot: "copilot",
  google: "google",
  google_shopping: "google",
  bing: "bing",
  microsoft_shopping: "microsoft_shopping",
  duckduckgo: "duckduckgo",
  yahoo: "yahoo",
  meta: "meta",
  facebook: "meta",
  fb: "meta",
  instagram: "meta",
  ig: "meta",
  threads: "meta",
  pinterest: "pinterest",
  tiktok: "tiktok",
  youtube: "youtube",
  reddit: "reddit",
  x: "x",
  twitter: "x",
  linkedin: "linkedin",
  email: "email",
  newsletter: "email",
  klaviyo: "email",
  mailchimp: "email",
  omnisend: "email",
}));

/** Tags these companies put on a link themselves, for one with no `utm_source`. */
const CLICK_TAGS: [string, TrafficSource][] = [
  ["gclid", "google"],
  ["srsltid", "google"],
  ["msclkid", "bing"],
  ["fbclid", "meta"],
  ["ttclid", "tiktok"],
];

const byHost = (host: string): TrafficSource | null => HOSTS.find(([re]) => re.test(host))?.[1] ?? null;

function hostOf(referrer: string | null | undefined): string | null {
  if (!referrer) return null;
  try {
    return new URL(referrer.includes("://") ? referrer : `https://${referrer}`).hostname.toLowerCase().replace(/^www\./, "");
  } catch {
    return null;
  }
}

/**
 * Null when it is not known: opened directly, or from another page of this store.
 * A link's own `utm_source` is believed first, because a merchant or a feed put it there.
 */
export function sourceOf(from: {
  params: URLSearchParams;
  /** The page that linked here: a full address, or just its host. */
  referrer?: string | null;
  /** This store's own host. */
  host?: string | null;
}): TrafficSource | null {
  const utm = from.params.get("utm_source")?.trim().toLowerCase();
  if (utm) return byHost(utm.replace(/^www\./, "")) ?? NAMES.get(utm.replace(/[\s-]+/g, "_")) ?? "other";
  const tagged = CLICK_TAGS.find(([tag]) => from.params.has(tag));
  if (tagged) return tagged[1];
  const host = hostOf(from.referrer);
  if (!host || host === hostOf(from.host)) return null;
  return byHost(host) ?? "other";
}

/** An assistant that fills a cart itself, by the name `parseAgentName` gives it. */
const AGENTS: Record<string, TrafficSource> = {
  Claude: "claude",
  GPTBot: "chatgpt",
  PerplexityBot: "perplexity",
  Gemini: "gemini",
  Agent: "agent",
};

export const agentSource = (agentName: string): TrafficSource | null => (Object.hasOwn(AGENTS, agentName) ? AGENTS[agentName] : null);
