import "server-only";

import { eq } from "drizzle-orm";
import { languageInfo } from "@markii/renderer/languages";
import type { checkRedeemable } from "../commerce/delivery";
import { db, digitalAssets, downloadGrants, orders } from "../db";
import { shopperErrorText } from "../i18n/errors";
import { shopperDays } from "./shopper-dates";

/**
 * What a download link leads to, **without using it** (§18.8, D133). Null for a
 * link that is not this store's, which reads the same as one that never existed.
 *
 * `language` is the one the order was placed in, which the receipt was written in
 * and the link in it usually does not say.
 */
export async function findDownload(orgId: string, token: string) {
  const [row] = await db
    .select({ grant: downloadGrants, asset: digitalAssets, language: orders.language })
    .from(downloadGrants)
    .leftJoin(digitalAssets, eq(digitalAssets.id, downloadGrants.assetId))
    .leftJoin(orders, eq(orders.id, downloadGrants.orderId))
    .where(eq(downloadGrants.token, token))
    .limit(1);
  if (!row || (row.asset && row.asset.orgId !== orgId)) return null;
  return row;
}

/** Why a link no longer works, in `lang`. A merchant's own reason stays as they wrote it. */
export async function redemptionRefusalText(
  refusal: NonNullable<ReturnType<typeof checkRedeemable>>,
  lang: string,
): Promise<string> {
  if (!refusal.wording) return refusal.message;
  if (refusal.code !== "expired") return shopperErrorText(refusal.wording.id, refusal.wording.vars, lang);
  const date = (await shopperDays(languageInfo(lang).locale))(refusal.expiresAt);
  return shopperErrorText("downloadExpired", { date }, lang);
}
