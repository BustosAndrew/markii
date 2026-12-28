import { generateKeyPairSync } from "node:crypto";
import { google as googleapis } from "googleapis";
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { merchantClient, type MerchantClient } from "./client";
import { productOffer } from "./offers";

const private_key = generateKeyPairSync("rsa", { modulusLength: 2048 }).privateKey.export({ type: "pkcs8", format: "pem" }) as string;

/** Every request the real Google library would have sent, answered here instead. */
type Call = { method: string; url: URL; body: unknown };
let calls: Call[];
let answer: (call: Call) => { status?: number; body: unknown };
let google: MerchantClient;

beforeEach(async () => {
  calls = [];
  // No token is asked for and no socket opened: the library builds the request, this answers it.
  const jwt = googleapis.auth.JWT.prototype as unknown as { getRequestMetadataAsync: () => Promise<{ headers: Headers }> };
  vi.spyOn(jwt, "getRequestMetadataAsync").mockResolvedValue({ headers: new Headers({ authorization: "Bearer t" }) });
  googleapis.options({
    fetchImplementation: async (input: string | URL | Request, init?: RequestInit) => {
      const url = new URL(input instanceof Request ? input.url : input);
      const call = { method: init?.method ?? "GET", url, body: init?.body ? JSON.parse(String(init.body)) : null };
      calls.push(call);
      const { status = 200, body } = answer(call);
      return Response.json(body, { status });
    },
  });
  google = await merchantClient({ client_email: "feed@tea.example", private_key }, "123");
});
afterEach(() => vi.restoreAllMocks());
afterAll(() => googleapis.options({}));

const sent = () => calls.map((c) => `${c.method} ${c.url.origin}${c.url.pathname}`);
const API = "https://merchantapi.googleapis.com";

describe("the requests Google gets", () => {
  it("checks the account, and registers the project with the merchant's email", async () => {
    answer = () => ({ body: {} });
    await google.check();
    await google.register("owner@tea.example");
    expect(sent()).toEqual([`GET ${API}/accounts/v1/accounts/123`, `POST ${API}/accounts/v1/accounts/123/developerRegistration:registerGcp`]);
    expect(calls[1].body).toEqual({ developerEmail: "owner@tea.example" });
  });

  it("makes its product list once, for the country chosen", async () => {
    answer = (c) => ({ body: c.method === "GET" ? {} : { name: "accounts/123/dataSources/9" } });
    expect(await google.dataSource("GB")).toBe("accounts/123/dataSources/9");
    expect(sent().at(-1)).toBe(`POST ${API}/datasources/v1/accounts/123/dataSources`);
    expect(calls.at(-1)!.body).toEqual({ displayName: "Markii", primaryProductDataSource: { countries: ["GB"] } });
  });

  it("uses the list it made before, moving it when the country changed", async () => {
    const mine = { name: "accounts/123/dataSources/9", displayName: "Markii", input: "API", primaryProductDataSource: { countries: ["US"] } };
    const theirs = { ...mine, name: "accounts/123/dataSources/1", displayName: "My own feed" };
    answer = () => ({ body: { dataSources: [theirs, mine] } });
    expect(await google.dataSource("US")).toBe(mine.name);
    expect(calls).toHaveLength(1);
    await google.dataSource("CA");
    expect(sent().at(-1)).toBe(`PATCH ${API}/datasources/v1/${mine.name}`);
    expect(calls.at(-1)!.url.searchParams.get("updateMask")).toBe("primaryProductDataSource.countries");
    expect(calls.at(-1)!.body).toEqual({ primaryProductDataSource: { countries: ["CA"] } });
  });

  it("adds a product to that list", async () => {
    answer = () => ({ body: {} });
    const offer = productOffer(
      { id: 7, name: "Tea", slug: "tea", description: null, currency: "USD", images: ["https://x.example/a.jpg"], requiresTierId: null, grantsRenewalInterval: "none", brand: null, condition: "new", items: [] },
      { id: "markii-7", variantId: null, title: "Tea", options: [], priceMinor: 500, regularMinor: null, inStock: true, gtin: null },
      { url: "https://tea.example", language: "en" },
    );
    await google.insert("accounts/123/dataSources/9", offer);
    expect(sent()).toEqual([`POST ${API}/products/v1/accounts/123/productInputs:insert`]);
    expect(calls[0].url.searchParams.get("dataSource")).toBe("accounts/123/dataSources/9");
    expect(calls[0].body).toEqual(offer);
  });
});

describe("what Google refuses", () => {
  const refused = async (status: number, message: string) => {
    answer = () => ({ status, body: { error: { code: status, message } } });
    return google.check().then(() => null, (e) => e);
  };

  it("is told apart: the project, one product, or the whole run", async () => {
    const project = await refused(401, "GCP project with id x and number 1 is not registered with the merchant account.");
    expect(project).toMatchObject({ status: 401, unregistered: true, aboutOneProduct: false });
    expect(await refused(400, "Invalid price")).toMatchObject({ message: "Invalid price", aboutOneProduct: true });
    expect(await refused(429, "Quota")).toMatchObject({ aboutOneProduct: false });
    // One request each, beyond the auth library's own second try at a 401.
    expect(calls.length).toBeLessThanOrEqual(4);
  });

  it("carries Google's sentence and nothing of the request", async () => {
    expect(JSON.stringify(await refused(403, "No access"))).not.toContain("Bearer");
  });
});
