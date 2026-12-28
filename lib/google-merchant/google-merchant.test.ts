import { generateKeyPairSync } from "node:crypto";
import { describe, expect, it, vi } from "vitest";
import { GoogleRefusal, parseServiceAccount } from "./client";
import { amountMicros, productOffer, skipReason } from "./offers";
import { sendPage, type FeedProduct } from "./sync";

const pem = generateKeyPairSync("rsa", { modulusLength: 2048 }).privateKey.export({ type: "pkcs8", format: "pem" }) as string;
const key = { type: "service_account", client_email: "feed@tea.iam.gserviceaccount.com", private_key: pem };

const product = (id: number, over: Partial<FeedProduct> = {}): FeedProduct => ({
  id,
  name: `Tea ${id}`,
  slug: `tea-${id}`,
  description: "<p>Green &amp; fresh</p>",
  priceCents: 1999,
  currency: "USD",
  images: ["https://files.example/tea.jpg"],
  stock: 3,
  trackStock: true,
  requiresTierId: null,
  grantsRenewalInterval: "none",
  brand: null,
  gtin: null,
  condition: "new",
  store: { url: "https://tea.example", language: "fr" },
  ...over,
});
const many = (n: number) => Array.from({ length: n }, (_, i) => product(i + 1));

/**
 * Google's auth library acts on the `type` in a credential: `external_account`
 * makes it read a file on this server and send it to an address in the same
 * JSON. Only a plain service account may get through, and only two fields of it.
 */
describe("a pasted Google key", () => {
  it("keeps the two fields signing needs and drops the rest", () => {
    expect(parseServiceAccount(JSON.stringify({ ...key, token_uri: "https://evil.example", universe_domain: "evil.example" }))).toEqual({
      client_email: key.client_email,
      private_key: pem,
    });
  });

  it.each([
    ["one that names a file to read", { ...key, type: "external_account", credential_source: { file: "/proc/self/environ" }, token_url: "https://evil.example" }],
    ["one that borrows another identity", { ...key, type: "impersonated_service_account" }],
    ["a user's own credentials", { type: "authorized_user", refresh_token: "x" }],
    ["one with no usable private key", { ...key, private_key: "-----BEGIN PRIVATE KEY-----\nnope\n-----END PRIVATE KEY-----" }],
    ["null", null],
  ])("refuses %s", (_name, json) => {
    expect(parseServiceAccount(JSON.stringify(json))).toBeNull();
  });

  it("refuses what is not JSON", () => expect(parseServiceAccount("{")).toBeNull());
});

describe("a product as Google gets it", () => {
  it("is in the store's own language and currency, with a label that does not name a country", () => {
    expect(productOffer(product(7), { url: "https://tea.example", language: "fr" }, new Date("2026-12-01T00:00:00Z"))).toEqual({
      offerId: "markii-7",
      contentLanguage: "fr",
      feedLabel: "MARKII",
      productAttributes: {
        title: "Tea 7",
        description: "Green & fresh",
        link: "https://tea.example/p/tea-7",
        imageLink: "https://files.example/tea.jpg",
        availability: "IN_STOCK",
        condition: "NEW",
        // Two weeks on: what stops being sent leaves Google by itself.
        expirationDate: "2026-12-15T00:00:00.000Z",
        price: { amountMicros: "19990000", currencyCode: "USD" },
      },
    });
  });

  it("states the price in the currency's own decimals", () => {
    expect(amountMicros(1999, "USD")).toBe("19990000");
    expect(amountMicros(1500, "JPY")).toBe("1500000000");
    expect(amountMicros(1500, "KWD")).toBe("1500000");
  });

  it("is out of stock only when it is counted and gone", () => {
    const at = (over: Partial<FeedProduct>) => productOffer(product(1, over), { url: "", language: "en" }).productAttributes.availability;
    expect(at({ stock: 0 })).toBe("OUT_OF_STOCK");
    expect(at({ stock: 0, trackStock: false })).toBe("IN_STOCK");
  });

  it("is left out, with a reason, when Google would refuse or misread it", () => {
    expect(skipReason(product(1))).toBeNull();
    expect(skipReason(product(1, { images: [] }))).toMatch(/photo/);
    expect(skipReason(product(1, { requiresTierId: 4 }))).toMatch(/Members/);
    expect(skipReason(product(1, { grantsRenewalInterval: "month" }))).toMatch(/Renewing/);
    expect(skipReason(product(1, { priceCents: 0 }))).toMatch(/price/);
  });
});

describe("sending a page", () => {
  it("sends every product, well past the fifty it used to stop at", async () => {
    const insert = vi.fn().mockResolvedValue(undefined);
    const page = await sendPage({ insert }, "accounts/1/dataSources/2", many(130));
    expect(page).toMatchObject({ synced: 130, failed: 0, stopped: null, through: 130 });
    expect(insert).toHaveBeenCalledTimes(130);
  });

  it("carries on past a product Google refuses, and says which and why", async () => {
    const insert = vi.fn(async (_s: string, o: { offerId: string }) => {
      if (o.offerId === "markii-2") throw new GoogleRefusal("Invalid image link", 400);
    });
    const page = await sendPage({ insert }, "s", [...many(3), product(4, { images: [] })]);
    expect(page).toMatchObject({ synced: 2, failed: 1, through: 4, stopped: null });
    expect(page.problems).toEqual([{ productId: 2, name: "Tea 2", message: "Invalid image link" }]);
    expect(page.skipped).toEqual([{ reason: "No photo, which Google requires", count: 1 }]);
  });

  it("stops when Google refuses the run, and resumes before the batch that was cut short", async () => {
    const insert = vi.fn(async (_s: string, o: { offerId: string }) => {
      if (Number(o.offerId.slice(7)) >= 15) throw new GoogleRefusal("Quota exceeded", 429);
    });
    const page = await sendPage({ insert }, "s", many(40));
    expect(page).toMatchObject({ synced: 10, failed: 0, through: 10 });
    expect(page.stopped).toMatch(/Wait a minute/);
    expect(insert).toHaveBeenCalledTimes(20);
  });

  it("stops at once on a key Google turns down, rather than blaming every product", async () => {
    const insert = vi.fn().mockRejectedValue(new GoogleRefusal("invalid_grant: account not found", 400));
    const page = await sendPage({ insert }, "s", many(40));
    expect(page).toMatchObject({ failed: 0, through: null, stopped: expect.stringMatching(/key/) });
    expect(insert).toHaveBeenCalledTimes(10);
  });

  it("notices when the list it adds to was deleted at Google", async () => {
    const page = await sendPage({ insert: vi.fn().mockRejectedValue(new GoogleRefusal("Data source not found", 404)) }, "s", many(1));
    expect(page).toMatchObject({ listGone: true, through: null, stopped: expect.stringMatching(/make a new one/) });
  });

  it("ends the page rather than run past its time", async () => {
    let t = 0;
    const page = await sendPage({ insert: vi.fn().mockResolvedValue(undefined) }, "s", many(40), () => (t += 70_000));
    expect(page).toMatchObject({ synced: 10, through: 10, stopped: null });
  });
});
