import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { gzipSync } from "node:zlib";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

/**
 * Against a real local server, because where the connection really goes is the
 * thing under test. `answers` is what the domain's owner replies, one per lookup.
 */
type Answer = { address: string; family: number }[];
const dns = vi.hoisted(() => ({ answers: [] as Answer[], asked: 0 }));
const next = () => dns.answers[Math.min(dns.asked++, dns.answers.length - 1)];
vi.mock("node:dns", () => ({ lookup: (_h: string, _o: object, cb: (e: null, a: Answer) => void) => cb(null, next()) }));
vi.mock("node:dns/promises", () => ({ lookup: async () => next() }));

/** Lets a test count this machine as public, to show that a permitted answer is where the request goes. */
const allow = vi.hoisted(() => ({ local: false }));
vi.mock("./public-address", async (real) => {
  const { isPublicAddress } = await real<typeof import("./public-address")>();
  return { isPublicAddress: (ip: string) => (allow.local && ip === "127.0.0.1") || isPublicAddress(ip) };
});

const { publicFetch } = await import("./public-fetch");
const { safeFetch } = await import("../importer");

const PUBLIC = [{ address: "93.184.216.34", family: 4 }];
const LOCAL = [{ address: "127.0.0.1", family: 4 }];
const get = (url: string) => publicFetch(url, { headers: {}, redirect: "manual", signal: AbortSignal.timeout(3_000) });
/** Why it failed: undici wraps the reason. */
const why = (url: string) => get(url).then(() => "connected", (e: Error) => String((e.cause as Error)?.message ?? e.message));

describe("publicFetch", () => {
  let server: Server;
  let port: number;
  let hosts: (string | undefined)[];

  beforeAll(async () => {
    server = createServer((req, res) => {
      hosts.push(req.headers.host);
      if (req.url === "/away") return res.writeHead(302, { location: "/secret" }).end();
      res.writeHead(200, { "content-encoding": "gzip" }).end(gzipSync("secret"));
    });
    await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
    port = (server.address() as AddressInfo).port;
  });
  afterAll(() => void server.close());
  beforeEach(() => {
    hosts = [];
    dns.asked = 0;
    allow.local = false;
  });

  /** The attack: a public answer for the check, this machine for the connection. */
  it("refuses a name that turns private after it was checked", async () => {
    dns.answers = [PUBLIC, LOCAL];
    expect(await safeFetch(`http://rebind.test:${port}/`)).toBeNull();
    expect(dns.asked).toBe(2);
    expect(hosts).toEqual([]);
  });

  it("refuses when any one of a name's addresses is private", async () => {
    dns.answers = [[...PUBLIC, ...LOCAL]];
    expect(await why(`http://mixed.test:${port}/`)).toContain("private address");
    dns.answers = [[]];
    expect(await why(`http://empty.test:${port}/`)).toContain("private address");
    expect(hosts).toEqual([]);
  });

  it.each(["127.0.0.1", "[::1]", "[::ffff:127.0.0.1]", "2130706433"])("refuses %s, which is never looked up", async (host) => {
    expect(await why(`http://${host}:${port}/`)).toContain("refusing to connect");
    expect(hosts).toEqual([]);
  });

  it("connects to the address it checked, by the name asked for, and reads the answer", async () => {
    allow.local = true;
    dns.answers = [LOCAL];
    const res = await get(`http://shop.test:${port}/`);
    expect([res.status, await res.text()]).toEqual([200, "secret"]);
    expect(hosts).toEqual([`shop.test:${port}`]);
  });

  it("leaves a redirect to the caller", async () => {
    allow.local = true;
    dns.answers = [LOCAL];
    const res = await get(`http://away.test:${port}/away`);
    expect([res.status, res.headers.get("location")]).toEqual([302, "/secret"]);
    expect(hosts).toHaveLength(1);
  });
});
