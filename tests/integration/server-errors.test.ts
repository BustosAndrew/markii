import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";
import { gatherFindings } from "@/lib/cron/report";
import { forgetOldErrors, recordServerError, serverErrorLines } from "@/lib/server-errors";
import { Cleanup, sql } from "./helpers";

/**
 * Unexpected errors, counted for the daily report and emailed at once where shoppers
 * pay (D151). Calls the module itself with a fake sender, so nothing is emailed: a
 * route that fails on demand is not something to leave in the app.
 */

const cleanup = new Cleanup();
/** Its own words, so the same error in two tests, or two runs, is not one error. */
let words = "";
let n = 0;
const letters = (x: number) => [...String(x)].map((d) => "abcdefghij"[Number(d)]).join("");
beforeEach(() => {
  words = `test error ${letters(Date.now())} ${letters(n++)}`;
});
afterAll(async () => {
  await sql`delete from server_errors where message like 'test error %'`;
  await sql`delete from rate_limit_counters where key like 'error-alert%'`;
  await cleanup.run();
});

const checkout = { method: "POST", path: "/api/checkout/session", params: { site: "tea" } };
const elsewhere = { method: "GET", path: "/api/search", params: { site: "tea" } };
type Mail = { subject: string; text?: string; idempotencyKey?: string };
const sender = () => vi.fn<(mail: Mail) => Promise<{ sent: true; provider: "resend"; id: string }>>(async () => ({ sent: true, provider: "resend", id: "test" }));
const mine = (lines: string[]) => lines.filter((l) => l.includes(words));

describe("unexpected errors", () => {
  it("are one row an hour with a count, and one line in the daily report", async () => {
    const send = sender();
    for (let i = 0; i < 3; i++) await recordServerError(new Error(words), elsewhere, { send });
    const rows = await sql`select place, count, stops_sales from server_errors where message = ${words}`;
    expect(rows).toEqual([{ place: "Storefront GET /api/search", count: 3, stops_sales: false }]);
    expect(send).not.toHaveBeenCalled();

    const finding = (await gatherFindings(new Date())).find((f) => f.title === "Errors on the site");
    expect(mine(finding?.lines ?? [])).toEqual([`Storefront GET /api/search: ${words} (3 times)`]);
  });

  it("are emailed at once where shoppers pay, once however many shoppers meet it", async () => {
    await sql`delete from rate_limit_counters where key = 'error-alerts'`;
    const send = sender();
    const now = new Date();
    await Promise.all(Array.from({ length: 5 }, () => recordServerError(new Error(words), checkout, { send, now })));
    expect(send).toHaveBeenCalledTimes(1);
    const [mail] = send.mock.calls[0];
    expect(mail.text).toContain(`Error: ${words}`);
    expect(mail.text).toContain("Store: tea");
    expect(mail.idempotencyKey).toMatch(/^error-alert\//);

    // Still failing much later: say so again.
    await recordServerError(new Error(words), checkout, { send, now: new Date(now.getTime() + 7 * 3600_000) });
    expect(send).toHaveBeenCalledTimes(2);
    expect(mine(await serverErrorLines(now))).toHaveLength(1);
  });

  it("send a handful of emails an hour at most, whatever goes wrong", async () => {
    await sql`delete from rate_limit_counters where key = 'error-alerts'`;
    const send = sender();
    const now = new Date();
    for (let i = 0; i < 8; i++) await recordServerError(new Error(`${words} ${letters(i)}`), checkout, { send, now });
    expect(send).toHaveBeenCalledTimes(5);
  });

  it("are deleted after 90 days", async () => {
    await recordServerError(new Error(words), elsewhere, { send: sender(), now: new Date(Date.now() - 91 * 86400_000) });
    await recordServerError(new Error(words), elsewhere, { send: sender() });
    await forgetOldErrors(new Date());
    expect(await sql`select 1 from server_errors where message = ${words}`).toHaveLength(1);
  });
});
