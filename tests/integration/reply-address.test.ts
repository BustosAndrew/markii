import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { invokeAction, undoInvocation } from "@/lib/actions";
import { sendMerchantMail } from "@/lib/email";
import { Cleanup, createTestStore, sql } from "./helpers";

/**
 * Where a customer's reply goes (D106), as the request to AWS has it. AWS itself
 * is replaced: nothing is sent.
 */
describe("replies to a store's email", () => {
  const cleanup = new Cleanup();
  let orgId: string;
  let siteId: number;
  let orderId: number;
  let billing: string;

  const sent = async (about: { siteId?: number; orderId?: number }) => {
    const bodies: any[] = [];
    vi.stubGlobal("fetch", async (_url: string, init: RequestInit) => {
      bodies.push(JSON.parse(String(init.body)));
      return Response.json({ MessageId: "test" });
    });
    const result = await sendMerchantMail(orgId, {
      to: "shopper@example.com", subject: "Your order", text: "Thanks", template: "order_confirmation", ...about,
    });
    expect(result, JSON.stringify(result)).toMatchObject({ sent: true });
    return { from: bodies[0].FromEmailAddress as string, replyTo: bodies[0].ReplyToAddresses as string[] | undefined };
  };

  beforeAll(async () => {
    const store = await createTestStore(cleanup, "replies");
    orgId = store.orgId;
    siteId = store.site.id;
    [{ billing_email: billing }] = await sql`select billing_email from organizations where id = ${orgId}` as any;
    const [order] = await sql`insert into orders (site_id, email, status, provider, currency, amount_cents, subtotal_minor, financial_status)
      values (${siteId}, 'shopper@example.com', 'success', 'stripe', 'USD', 1400, 1400, 'paid') returning id`;
    orderId = order.id;
    cleanup.orderIds.push(orderId);
    vi.stubEnv("AWS_ACCESS_KEY_ID", "test");
    vi.stubEnv("AWS_SECRET_ACCESS_KEY", "test");
    vi.stubEnv("AWS_REGION", "us-west-2");
    vi.stubEnv("ROOT_DOMAIN", "markii.test");
  });
  afterEach(() => vi.unstubAllGlobals());
  afterAll(async () => {
    vi.unstubAllEnvs();
    await sql`delete from email_deliveries where org_id = ${orgId}`;
    await sql`delete from email_identities where org_id = ${orgId}`;
    await cleanup.run();
  });

  it("goes to the billing email from the store's Markii address, where nobody can receive", async () => {
    const mail = await sent({ orderId });
    expect(mail.from).toContain(".markii.test>");
    expect(mail.replyTo).toEqual([billing]);
    expect((await sent({ siteId })).replyTo).toEqual([billing]);
  });

  it("goes to the address the merchant chose, and undoing the choice goes back", async () => {
    const actor = { type: "system" as const, id: "test", orgId };
    await expect(invokeAction("sites.update", { siteId, contactEmail: "not an email" }, { actor })).rejects.toThrow();
    const set = await invokeAction("sites.update", { siteId, contactEmail: " help@tea.example " }, { actor });
    expect((await sent({ orderId })).replyTo).toEqual(["help@tea.example"]);
    await undoInvocation(set.invocationId, { actor });
    expect((await sent({ orderId })).replyTo).toEqual([billing]);
  });

  it("never shows the billing email once the merchant sends from their own domain", async () => {
    await sql`insert into email_identities (org_id, domain, status, verified_at) values (${orgId}, 'tea.example', 'verified', now())`;
    expect((await sent({ orderId })).replyTo).toBeUndefined();
    await sql`update email_identities set reply_to = 'owner@tea.example' where org_id = ${orgId}`;
    expect((await sent({ orderId })).replyTo).toEqual(["owner@tea.example"]);
    // Each store can still have its own.
    await sql`update sites set contact_email = 'help@tea.example' where id = ${siteId}`;
    expect((await sent({ orderId })).replyTo).toEqual(["help@tea.example"]);
  });
});
