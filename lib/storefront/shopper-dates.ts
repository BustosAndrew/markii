import "server-only";

import { headers } from "next/headers";
import { isTimeZone } from "@/lib/time-zone";

/**
 * Set by Vercel on every request, from the visitor's network address. These pages run
 * no script, so it is the only way to know. It is a good guess, wrong behind a VPN, and
 * absent off Vercel: nothing may be decided by it, only shown.
 */
const VISITOR_TIME_ZONE_HEADER = "x-vercel-ip-timezone";

/**
 * Writes dates as this shopper reads them: in their language, on their own day. An order
 * placed on the evening of October 2 in Los Angeles is already October 3 in UTC, which is
 * what is used when the zone is unknown.
 *
 * Every date a storefront page or message shows about someone's own order, download or
 * membership goes through here, so no two of them disagree. Email does not: nobody's zone
 * is known when it is sent, so it gives the time and says UTC (`lib/email/dates.ts`).
 */
export async function shopperDays(locale: string): Promise<(date: Date) => string> {
  const zone = (await headers()).get(VISITOR_TIME_ZONE_HEADER);
  const format = new Intl.DateTimeFormat(locale, {
    dateStyle: "long",
    timeZone: zone && isTimeZone(zone) ? zone : "UTC",
  });
  return (date) => format.format(date);
}
