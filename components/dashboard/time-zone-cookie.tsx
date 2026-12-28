"use client";

import { useEffect } from "react";
import { useRouter } from "next/navigation";
import { TIME_ZONE_COOKIE } from "@/lib/time-zone";

/**
 * Tells the server which time zone this browser is in, so From and To mean the
 * viewer's own days. Checked on every load, because people travel.
 */
export function TimeZoneCookie() {
  const router = useRouter();
  useEffect(() => {
    const zone = Intl.DateTimeFormat().resolvedOptions().timeZone;
    if (!zone) return;
    const pair = `${TIME_ZONE_COOKIE}=${encodeURIComponent(zone)}`;
    if (document.cookie.split("; ").includes(pair)) return;
    document.cookie = `${pair}; path=/dashboard; max-age=${60 * 60 * 24 * 365}; samesite=lax`;
    // A list already filtered by date was read in the wrong zone.
    const shown = new URLSearchParams(window.location.search);
    if (shown.has("from") || shown.has("to")) router.refresh();
  }, [router]);
  return null;
}
