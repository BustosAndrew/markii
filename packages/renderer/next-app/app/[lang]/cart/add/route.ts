import { cookies } from "next/headers";
import { NextResponse } from "next/server";
import { labelsOf, languagePrefix } from "../../../../lib/language";
import { asShopper, getStore, storeBase } from "../../../../lib/markii";

/**
 * `POST /cart/add` — the buy form's target. Builds the cart on Markii from
 * this server (as the signed-in shopper, when there is one, so members-only
 * products are allowed and the cart is theirs at checkout), keeps the cart's
 * token in a cookie on **this** site so later adds land in the same cart,
 * then sends the shopper to the store's hosted checkout on Markii to pay.
 *
 * In the page's language throughout: the cart is built under the same prefix
 * on Markii, so its line names and any refusal come back in it, the order's
 * emails go out in it, and the hosted checkout opens in it.
 *
 * Payment never touches this app: card details go to the merchant's own
 * Stripe account through Markii's checkout, as on the store itself.
 */
const CART_COOKIE = "markii_cart";

export async function POST(req: Request, { params }: { params: Promise<{ lang: string }> }) {
  const { lang } = await params;
  const form = await req.formData();
  const productId = Number(form.get("productId"));
  const variantRaw = form.get("variantId");
  const variantId = variantRaw ? Number(variantRaw) : undefined;
  const quantity = Math.min(Math.max(Number(form.get("quantity") ?? 1) || 1, 1), 99);
  const slug = String(form.get("slug") ?? "");
  // Ticked optional add-ons; Markii keeps only ids the product offers, and adds the required ones itself.
  const ids = (values: (FormDataEntryValue | null)[]) =>
    values
      .map(Number)
      .filter((id) => Number.isInteger(id) && id > 0)
      .slice(0, 20);
  const addOnIds = ids(form.getAll("addOnIds"));
  // The option of each add-on that comes in several: every required one, and the optional ones that were ticked.
  const addOnVariantIds = ids([...form.getAll("addOnVariantIds"), ...addOnIds.map((id) => form.get(`addOnVariant-${id}`))]);
  const line = { productId, variantId, quantity, addOnIds, addOnVariantIds };
  if (!Number.isInteger(productId) || productId <= 0) return NextResponse.json({ error: "productId is required" }, { status: 400 });

  const jar = await cookies();
  let token = jar.get(CART_COOKIE)?.value ?? null;
  let res: Response | null = null;
  if (token) {
    // A cart already checked out, expired or unknown answers non-200 here: start a fresh one.
    // Asked first so a real refusal of the line (members only, another currency) is shown, not hidden by a new cart.
    const current = await asShopper(lang, `/api/cart/${encodeURIComponent(token)}`);
    if (current.ok) res = await asShopper(lang, `/api/cart/${encodeURIComponent(token)}`, { method: "PATCH", body: { add: line } });
  }
  if (!res) {
    res = await asShopper(lang, "/api/cart", { method: "POST", body: line });
  }

  const body = (await res.json().catch(() => null)) as { token?: string; error?: { message?: string } } | null;
  if (!res.ok || !body?.token) {
    const store = body?.error?.message ? null : await getStore(lang).catch(() => null);
    const message = body?.error?.message ?? labelsOf(store?.store ?? {}).product.addFailed;
    const page = `${languagePrefix(lang)}/p/${encodeURIComponent(slug)}`;
    return NextResponse.redirect(new URL(`${page}?cart_error=${encodeURIComponent(message)}`, req.url), 303);
  }

  token = body.token;
  jar.set(CART_COOKIE, token, { httpOnly: true, sameSite: "lax", secure: true, path: "/", maxAge: 60 * 60 * 24 * 30 });
  return NextResponse.redirect(`${storeBase(lang)}/cart?recover=${encodeURIComponent(token)}`, 303);
}
