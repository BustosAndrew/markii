import { afterEach, describe, expect, it, vi } from "vitest";
import { getCart, setCartLanguage } from "./storefront-cart";

/** Where the cart's calls go. A store open by path shares its host with Markii, whose `/api` has no cart. */
describe("cart addresses", () => {
  afterEach(() => {
    setCartLanguage(null);
    vi.unstubAllGlobals();
  });

  const calledFrom = async (pathname: string) => {
    const fetch = vi.fn<(url: string) => Promise<Response>>(async () => new Response("{}"));
    vi.stubGlobal("fetch", fetch);
    vi.stubGlobal("window", { location: { pathname } });
    await getCart("abc");
    return fetch.mock.calls[0][0];
  };

  it("starts at the root on the store's own address", async () => {
    expect(await calledFrom("/p/milo")).toBe("/api/cart/abc");
    expect(await calledFrom("/")).toBe("/api/cart/abc");
  });

  it("stays inside the store when it is open by path", async () => {
    expect(await calledFrom("/_sites/milo/p/milo")).toBe("/_sites/milo/api/cart/abc");
    expect(await calledFrom("/_sites/milo")).toBe("/_sites/milo/api/cart/abc");
  });

  it("keeps the shopper's language in both", async () => {
    setCartLanguage("fr");
    expect(await calledFrom("/fr/cart")).toBe("/fr/api/cart/abc");
    expect(await calledFrom("/_sites/milo/fr/cart")).toBe("/_sites/milo/fr/api/cart/abc");
  });
});
