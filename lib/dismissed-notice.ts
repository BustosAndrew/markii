/**
 * The account notice this browser last closed, one per organization.
 *
 * A cookie rather than `localStorage`, so the server leaves a closed banner out
 * of the page instead of drawing it and having it vanish once React loads. It is
 * a preference and grants nothing.
 */
const cookieName = (orgId: string) => `markii-closed-notice-${orgId}`;

/** On the server, where `cookies()` has already decoded the value. */
export function closedNoticeFrom(
  store: { get(name: string): { value: string } | undefined },
  orgId: string,
): string | null {
  return store.get(cookieName(orgId))?.value ?? null;
}

export function readClosedNotice(orgId: string): string | null {
  const prefix = `${cookieName(orgId)}=`;
  const found = document.cookie.split("; ").find((part) => part.startsWith(prefix));
  if (!found) return null;
  try {
    return decodeURIComponent(found.slice(prefix.length));
  } catch {
    return null;
  }
}

export function saveClosedNotice(orgId: string, notice: string) {
  const year = 60 * 60 * 24 * 365;
  document.cookie = `${cookieName(orgId)}=${encodeURIComponent(notice)}; path=/dashboard; max-age=${year}; samesite=lax`;
}
