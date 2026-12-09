import { cookies } from "next/headers";
import { NextResponse } from "next/server";
import { storeBase } from "../../../lib/markii";

/**
 * `GET /cart` — the header's Cart link: the store's hosted cart, in the page's
 * language, with this shopper's cart when there is one.
 */
export async function GET(_req: Request, { params }: { params: Promise<{ lang: string }> }) {
  const { lang } = await params;
  const token = (await cookies()).get("markii_cart")?.value;
  return NextResponse.redirect(`${storeBase(lang)}/cart${token ? `?recover=${encodeURIComponent(token)}` : ""}`, 303);
}
