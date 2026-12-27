import { sql } from "drizzle-orm";
import { db, exchangeRates, type DbHandle } from "../db";
import { fetchWithin } from "../http/outbound";
import { BILLING_CURRENCY } from "./usd";

/**
 * The daily exchange rates sales are counted with (D134), from the European Central
 * Bank's reference rates: free, published each working day at about 16:00 in
 * Frankfurt, for the euro and some thirty others.
 *
 * **Checkout never asks the bank.** It reads what was saved here, so a day the bank
 * does not answer costs a day-old rate and nothing else.
 */
const FEED = "https://www.ecb.europa.eu/stats/eurofxref/eurofxref-daily.xml";

/** Fewer than this is a damaged file. The bank has published about thirty for years. */
const FEWEST = 20;

/** Longer than any run of bank holidays. Past it, something has stopped. */
const STALE_DAYS = 7;

export type PublishedRates = { publishedOn: string; perUsd: Record<string, string> };

/** The bank quotes everything per euro, so each is divided by the dollar's own quote. Throws on a file it cannot trust. */
export function parseRates(xml: string): PublishedRates {
  const publishedOn = /time=['"](\d{4}-\d{2}-\d{2})['"]/.exec(xml)?.[1];
  const perEuro = new Map<string, number>([["EUR", 1]]);
  for (const [, currency, rate] of xml.matchAll(/currency=['"]([A-Z]{3})['"]\s+rate=['"](\d+(?:\.\d+)?)['"]/g)) {
    if (Number(rate) > 0) perEuro.set(currency, Number(rate));
  }
  const dollar = perEuro.get(BILLING_CURRENCY);
  if (!publishedOn || !dollar || perEuro.size < FEWEST) {
    throw new Error("The European Central Bank's file of exchange rates could not be read.");
  }
  perEuro.delete(BILLING_CURRENCY);
  return {
    publishedOn,
    perUsd: Object.fromEntries([...perEuro].map(([currency, rate]) => [currency, (rate / dollar).toFixed(8)])),
  };
}

/** Saves them over the last ones. An older file never replaces a newer one, and a currency left out keeps its last rate. */
export async function saveRates(rates: PublishedRates, handle: DbHandle = db): Promise<void> {
  await handle
    .insert(exchangeRates)
    .values(Object.entries(rates.perUsd).map(([currency, perUsd]) => ({ currency, perUsd, publishedOn: rates.publishedOn })))
    .onConflictDoUpdate({
      target: exchangeRates.currency,
      set: { perUsd: sql`excluded.per_usd`, publishedOn: sql`excluded.published_on` },
      setWhere: sql`${exchangeRates.publishedOn} <= excluded.published_on`,
    });
}

/** The nightly job. A day the bank does not answer is a problem to report, never a reason to drop what is saved. */
export async function refreshRates(now = new Date()): Promise<{ publishedOn: string | null; currencies: number; problems: string[] }> {
  const problems: string[] = [];
  let publishedOn: string | null = null;
  try {
    const res = await fetchWithin("European Central Bank", FEED);
    if (!res.ok) throw new Error(`The European Central Bank answered ${res.status}.`);
    const rates = parseRates(await res.text());
    await saveRates(rates);
    publishedOn = rates.publishedOn;
  } catch (e) {
    problems.push(`Exchange rates were not updated, so sales are counted at the last ones saved. ${e instanceof Error ? e.message : ""}`.trim());
  }

  const saved = await db.select().from(exchangeRates);
  const oldest = new Date(now.getTime() - STALE_DAYS * 86_400_000).toISOString().slice(0, 10);
  const stale = saved.filter((r) => r.publishedOn < oldest).map((r) => r.currency).sort();
  if (stale.length > 0) problems.push(`No new exchange rate for over ${STALE_DAYS} days: ${stale.join(", ")}.`);
  return { publishedOn, currencies: saved.length, problems };
}
