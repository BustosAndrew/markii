import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { invokeAction } from "@/lib/actions";
import { Cleanup, createTestStore, sql } from "./helpers";

/** A customer's saved addresses: corrected, removed, one default at a time, and never in the audit log (D112). */

const cleanup = new Cleanup();
const LINE = `${Date.now()} Hidden Lane`;
let orgId: string;
let otherOrg: string;
let customerId: number;
let neighbour: number;

const act = (id: string, input: object, org = orgId) =>
  invokeAction<any>(id, input, { actor: { type: "system", id: "test", orgId: org } });
const saved = () => sql`select * from customer_addresses where customer_id = ${customerId} order by id`;
const add = async (more: object = {}) =>
  (await act("customers.addAddress", { customerId, line1: LINE, city: "Austin", province: "texas", country: "us", ...more })).result.id as number;

beforeAll(async () => {
  const store = await createTestStore(cleanup, "addresses");
  const other = await createTestStore(cleanup, "addresses-other");
  [{ org_id: orgId }] = (await sql`select org_id from sites where id = ${store.site.id}`) as any;
  [{ org_id: otherOrg }] = (await sql`select org_id from sites where id = ${other.site.id}`) as any;
  const make = async (email: string) =>
    (await sql`insert into customers (site_id, email) values (${store.site.id}, ${email}) returning id`)[0].id as number;
  customerId = await make("one@example.com");
  neighbour = await make("two@example.com");
});

afterAll(() => cleanup.run());

describe("saved addresses", () => {
  it("corrects the fields given, keeps the rest, and has one default at a time", async () => {
    const first = await add({ isDefault: true, name: "Ana", phone: "555" });
    const second = await add({ postalCode: "78701" });
    expect((await saved())[0]).toMatchObject({ province: "TX", country: "US", is_default: true });

    await act("customers.updateAddress", { customerId, addressId: second, city: " Dallas ", isDefault: true });
    const [a, b] = await saved();
    expect(a).toMatchObject({ id: first, is_default: false, city: "Austin" });
    expect(b).toMatchObject({ id: second, is_default: true, city: "Dallas", line1: LINE, postal_code: "78701", province: "TX" });

    await act("customers.updateAddress", { customerId, addressId: first, phone: null });
    expect((await saved())[0]).toMatchObject({ phone: null, name: "Ana", is_default: false });
  });

  it("refuses a country or state that does not exist, and changes nothing", async () => {
    const before = await saved();
    const addressId = before[0].id;
    await expect(act("customers.updateAddress", { customerId, addressId, province: "Narnia" })).rejects.toMatchObject({ status: 400 });
    await expect(act("customers.updateAddress", { customerId, addressId, country: "ZZ" })).rejects.toMatchObject({ status: 400 });
    await expect(add({ province: "Narnia" })).rejects.toMatchObject({ status: 400 });
    expect(await saved()).toEqual(before);
  });

  it("can make an address the default however it was once typed", async () => {
    const [row] = await sql`insert into customer_addresses (customer_id, line1, city, province, country)
      values (${customerId}, ${LINE}, 'Reno', 'Nevada state', 'US') returning id`;
    await act("customers.updateAddress", { customerId, addressId: row.id, isDefault: true });
    expect((await saved()).filter((a) => a.is_default).map((a) => [a.id, a.province])).toEqual([[row.id, "Nevada state"]]);
  });

  it("is out of reach of another account, and only changes under its own customer", async () => {
    const before = await saved();
    const addressId = before[0].id;
    for (const id of ["customers.updateAddress", "customers.deleteAddress"]) {
      const change = id === "customers.updateAddress" ? { city: "Elsewhere" } : {};
      await expect(act(id, { customerId, addressId, ...change }, otherOrg)).rejects.toMatchObject({ status: 404 });
      await expect(act(id, { customerId: neighbour, addressId, ...change })).rejects.toMatchObject({ status: 404 });
    }
    expect(await saved()).toEqual(before);
  });

  it("removes one, and leaves no address in the audit log", async () => {
    const before = await saved();
    await act("customers.deleteAddress", { customerId, addressId: before[0].id });
    expect((await saved()).map((a) => a.id)).toEqual(before.slice(1).map((a) => a.id));

    const log = await sql`select action_id, input, result, diff, error_message from action_invocations
      where org_id = ${orgId} and action_id like 'customers.%Address'`;
    expect(new Set(log.map((r) => r.action_id))).toEqual(
      new Set(["customers.addAddress", "customers.updateAddress", "customers.deleteAddress"]),
    );
    const text = JSON.stringify(log);
    for (const kept of [LINE, "Dallas", "78701", "arnia"]) expect(text).not.toContain(kept);
  });
});
