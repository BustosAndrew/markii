import "server-only";
import { cookies } from "next/headers";
import { isTimeZone, TIME_ZONE_COOKIE } from "@/lib/time-zone";
import { firstParam } from "./load";

/**
 * A page's From and To, with the time zone they are days in: the viewer's, which is
 * the one every date on the page is shown in. Pass all three to the list and to its
 * export, so both hold the same rows. Before the cookie is set, the days are UTC's.
 */
export async function dayFilters(sp: Record<string, string | string[] | undefined>) {
  const from = firstParam(sp.from) || undefined;
  const to = firstParam(sp.to) || undefined;
  if (!from && !to) return { from, to, tz: undefined };
  const zone = (await cookies()).get(TIME_ZONE_COOKIE)?.value;
  return { from, to, tz: zone && isTimeZone(zone) ? zone : undefined };
}
