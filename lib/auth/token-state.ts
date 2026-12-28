import { and, gt, isNull, or } from "drizzle-orm";
import { apiTokens, type ApiToken } from "../db/schema";

/**
 * Whether an API token still authorizes anything (D153): not revoked, and not past
 * its expiry. **Every check of a token asks this**, never `revokedAt` alone.
 */
export const tokenWorks = (now = new Date()) =>
  and(isNull(apiTokens.revokedAt), or(isNull(apiTokens.expiresAt), gt(apiTokens.expiresAt, now)));

export const tokenExpired = (token: Pick<ApiToken, "expiresAt">, now = new Date()): boolean =>
  token.expiresAt !== null && token.expiresAt <= now;
