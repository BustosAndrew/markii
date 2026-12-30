import { NextResponse } from "next/server";
import { handler, notFound } from "@/lib/api";
import { loadStore } from "@/lib/commerce/cart";
import { EXAMPLE_COOKIE, isExampleStore } from "@/lib/example-store";
import { storefrontUrl } from "@/lib/queries";

/**
 * `POST /api/example-account`: signs in and out of the example store's made-up account.
 * The cookie only remembers which of the two the visitor chose. It opens nothing real.
 */
export const POST = handler(async (req, { params }) => {
  const site = await loadStore((await params).site);
  if (!isExampleStore(site)) throw notFound("Not found");
  const step = (await req.formData().catch(() => null))?.get("do");
  const res = NextResponse.redirect(`${storefrontUrl(site)}/account${step === "confirm" ? "?step=ready" : ""}`, { status: 303 });
  if (step === "sign-out") res.cookies.delete(EXAMPLE_COOKIE);
  else res.cookies.set(EXAMPLE_COOKIE, "1", { httpOnly: true, sameSite: "lax", secure: process.env.NODE_ENV === "production", path: "/" });
  return res;
});
