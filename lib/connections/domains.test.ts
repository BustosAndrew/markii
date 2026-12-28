import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { STORE_CHECK_HEADER, STORE_CHECK_PATH } from "../domains/store-check";
import type { DnsObservation } from "../domains/verification";
import { checkStoreDomain, type Get } from "./domains";

const pointed = async (): Promise<DnsObservation> => ({ txt: [], cname: ["target.example"], a: [], targetIps: [], problem: null });
const away = async (): Promise<DnsObservation> => ({ txt: [], cname: [], a: ["203.0.113.9"], targetIps: [], problem: null });
const unreadable = async (): Promise<DnsObservation> => ({ txt: [], cname: [], a: [], targetIps: [], problem: "timeout" });
const answers = (...given: (Response | Error)[]) => {
  const get = vi.fn<Get>(async () => {
    const next = given.shift()!;
    if (next instanceof Error) throw next;
    return next;
  });
  return get;
};
const store = (slug = "tea") => new Response(null, { status: 204, headers: { [STORE_CHECK_HEADER]: slug } });
const check = (get: Get, observe = away) => checkStoreDomain("shop.example", "tea", { get, observe });

beforeEach(() => vi.stubEnv("SITE_DOMAIN_CNAME_TARGET", "target.example"));
afterEach(() => vi.unstubAllEnvs());

it("works when the store answers, however its DNS is set up", async () => {
  const get = answers(store());
  expect(await check(get)).toEqual({ state: "works" });
  expect(get).toHaveBeenCalledWith(`https://shop.example${STORE_CHECK_PATH}`);
  // A domain that forwards to the store still opens it.
  expect(await check(answers(new Response(null, { status: 308, headers: { location: "https://www.shop.example/x" } }), store()))).toEqual({ state: "works" });
});

it("is the merchant's to fix when it leads somewhere else, and Markii's when it leads here", async () => {
  const parked = () => answers(new Response("For sale", { status: 200 }));
  expect(await check(parked())).toEqual({ state: "elsewhere" });
  expect(await check(answers(new Error("getaddrinfo ENOTFOUND shop.example")))).toEqual({ state: "elsewhere" });
  expect(await check(answers(store("other")))).toEqual({ state: "elsewhere" });
  expect(await check(answers(new Error("certificate has expired")), pointed)).toEqual({ state: "ours", why: "certificate has expired" });
});

it("takes neither a visitor turned away nor unreadable DNS as proof", async () => {
  for (const status of [403, 429, 503]) expect(await check(answers(new Response(null, { status })))).toEqual({ state: "unknown" });
  expect(await check(answers(new Error("timeout")), unreadable)).toEqual({ state: "unknown" });
});

it("gives up on a domain that forwards in circles", async () => {
  const round = Array.from({ length: 9 }, () => new Response(null, { status: 302, headers: { location: "/again" } }));
  const get = answers(...round);
  expect(await check(get)).toEqual({ state: "elsewhere" });
  expect(get.mock.calls.length).toBeLessThan(6);
});
