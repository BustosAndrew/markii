import { request } from "node:http";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { sweepConnections, type SweepOptions } from "@/lib/connections";
import { BOUNCE_PROBE, checkBounces, noteProbeReturned } from "@/lib/connections/bounces";
import type { DomainCheck } from "@/lib/connections/domains";
import { Cleanup, createTestStore, sql } from "./helpers";
import { BASE_URL } from "./setup";

/** The daily check of what fails without an error (D158). */
const cleanup = new Cleanup();
const DAY = 24 * 60 * 60 * 1000;
let orgId: string;
let siteId: number;
let slug: string;
let domain: string;

beforeAll(async () => {
  const store = await createTestStore(cleanup, "connections");
  orgId = store.orgId;
  siteId = store.site.id;
  slug = store.site.slug;
  domain = `${slug}.example.com`;
  await sql`update organizations set billing_email = ${`owner-${orgId}@example.com`} where id = ${orgId}`;
  await sql`update sites set status = 'live', custom_domain = ${domain}, domain_status = 'verified', domain_verified_at = now() where id = ${siteId}`;
});
const clear = () => sql`delete from connection_checks where key in (${`domain:${domain}`}, ${`email:${domain}`}, 'bounces')`;
beforeEach(clear);
afterEach(() => vi.unstubAllEnvs());
afterAll(async () => {
  await clear();
  await cleanup.run();
});

const row = async (key: string) => (await sql`select * from connection_checks where key = ${key}`)[0];

function sweeper(over: SweepOptions = {}) {
  const send = vi.fn(async (mail: { to: string; subject: string }) => ({ sent: true as const, provider: "resend" as const, id: mail.subject }));
  const run = (day: number, extra: SweepOptions = {}) =>
    sweepConnections({ onlyOrgId: orgId, now: new Date(Date.now() + day * DAY), send: send as never, ...over, ...extra });
  return { send, run };
}

describe("a store's own domain", () => {
  const found = (state: DomainCheck) => ({ checkDomain: async () => state });

  it("is told to the merchant once, on the second day, and again only after it has worked", async () => {
    const { send, run } = sweeper(found({ state: "elsewhere" }));
    expect(await run(0)).toMatchObject({ storeDomains: 1, told: 0, problems: [] });
    expect(send).not.toHaveBeenCalled();
    expect(await run(1)).toMatchObject({ told: 1, problems: [] });
    expect(send.mock.calls[0][0]).toMatchObject({ to: `owner-${orgId}@example.com`, subject: expect.stringContaining(`${domain} no longer opens`) });
    await run(2);
    expect(send).toHaveBeenCalledTimes(1);

    await run(3, found({ state: "works" }));
    expect(await row(`domain:${domain}`)).toMatchObject({ failing_since: null, told_at: null });
    await run(4);
    expect(send).toHaveBeenCalledTimes(1);
    await run(5);
    expect(send).toHaveBeenCalledTimes(2);
    // Nothing was disconnected.
    expect((await sql`select domain_status from sites where id = ${siteId}`)[0].domain_status).toBe("verified");
  });

  it("goes to Markii, not the merchant, when the DNS is right", async () => {
    const { send, run } = sweeper(found({ state: "ours", why: "certificate has expired" }));
    expect((await run(0)).problems).toEqual([]);
    expect((await run(1)).problems).toEqual([`${domain} (store ${siteId}) points to Markii but does not open the store: certificate has expired.`]);
    expect(send).not.toHaveBeenCalled();
  });

  it("tries again the next day when the email did not go", async () => {
    const { run } = sweeper(found({ state: "elsewhere" }));
    await run(0);
    const failed = await run(1, { send: (async () => ({ sent: false, provider: "resend", reason: "Down" })) as never });
    expect(failed.problems).toEqual([expect.stringContaining("Down")]);
    expect(await run(2)).toMatchObject({ told: 1 });
  });

  it("is left alone while nobody can tell, and while the store is paused", async () => {
    const { run } = sweeper(found({ state: "unknown" }));
    expect(await run(0)).toMatchObject({ storeDomains: 0 });
    await sql`update sites set status = 'paused' where id = ${siteId}`;
    expect(await run(0, found({ state: "elsewhere" }))).toMatchObject({ storeDomains: 0 });
    await sql`update sites set status = 'live' where id = ${siteId}`;
    expect(await row(`domain:${domain}`)).toBeUndefined();
  });
});

it("follows a sending domain that breaks until it works again", async () => {
  await sql`update sites set status = 'draft' where id = ${siteId}`;
  await sql`insert into email_identities (org_id, domain, status, verified_at) values (${orgId}, ${domain}, 'verified', now())`;
  const says = (status: string) => ({
    refresh: (async (identity: object) => {
      await sql`update email_identities set status = ${status}, verified_at = ${status === "verified" ? new Date() : null} where domain = ${domain}`;
      return { ok: true, identity: { ...identity, status } };
    }) as never,
  });
  const { send, run } = sweeper(says("temporary_failure"));
  expect(await run(0)).toMatchObject({ emailDomains: 1, told: 0 });
  expect(await run(1)).toMatchObject({ emailDomains: 1, told: 1 });
  expect(send.mock.calls[0][0].subject).toBe(`We can no longer send your email from ${domain}`);
  expect(await run(2, says("verified"))).toMatchObject({ emailDomains: 1, told: 0 });
  expect(await row(`email:${domain}`)).toMatchObject({ failing_since: null });
  await sql`delete from email_identities where domain = ${domain}`;
  await sql`update sites set status = 'live' where id = ${siteId}`;
});

it("notices when a test bounce is never reported back", async () => {
  vi.stubEnv("AWS_ACCESS_KEY_ID", "x");
  vi.stubEnv("AWS_SECRET_ACCESS_KEY", "x");
  vi.stubEnv("AWS_REGION", "us-west-2");
  vi.stubEnv("SES_CONFIGURATION_SET", "set");
  vi.stubEnv("ROOT_DOMAIN", "markii.example");
  const send = vi.fn(async () => ({ sent: true as const, provider: "ses" as const, id: "m" }));
  const day = (n: number) => new Date(Date.now() + n * DAY);
  expect(await checkBounces(day(0), send)).toEqual([]);
  expect(send).toHaveBeenCalledWith(expect.objectContaining({ to: BOUNCE_PROBE }), expect.objectContaining({ address: "bounce-check@markii.example" }));

  expect(await noteProbeReturned(["shopper@example.com"], day(0))).toBe(false);
  expect(await noteProbeReturned([BOUNCE_PROBE], new Date(day(0).getTime() + 5_000))).toBe(true);
  expect(await checkBounces(day(1), send)).toEqual([]);
  // The second one never came back.
  expect(await checkBounces(day(2), send)).toEqual([expect.stringMatching(/bounced and Markii was never told/)]);
  // Run twice in a row, it does not judge the one it has just sent.
  expect(await checkBounces(new Date(day(2).getTime() + 60_000), send)).toEqual([]);
  expect(send).toHaveBeenCalledTimes(3);

  vi.stubEnv("SES_CONFIGURATION_SET", "");
  expect(await checkBounces(day(3), send)).toEqual([expect.stringContaining("SES_CONFIGURATION_SET")]);
});

it("the store says which one it is on its own domain, and no other host does", async () => {
  const ask = (host: string) =>
    new Promise<{ status?: number; store?: string }>((done, fail) => {
      const url = new URL("/.well-known/markii-store", BASE_URL);
      request(url, { headers: { host } }, (res) => {
        res.resume();
        done({ status: res.statusCode, store: res.headers["x-markii-store"] as string | undefined });
      })
        .on("error", fail)
        .end();
    });
  expect(await ask(domain)).toEqual({ status: 204, store: slug });
  expect((await ask(`nobody-${slug}.example.com`)).store).toBeUndefined();
  expect((await ask("localhost")).store).toBeUndefined();
});
