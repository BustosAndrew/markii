import { and, eq, isNull, ne, sql } from "drizzle-orm";
import { z } from "zod";
import { normalizeAddress, regionsOf, unknownCountry } from "../../address";
import { badRequest, conflict, notFound } from "../../api";
import { eraseCustomerDetails } from "../../commerce/erase-customer";
import { recordGuest } from "../../commerce/guest-customers";
import { customerAddresses, customers, orders, sites } from "../../db";
import { ownSites, siteScope } from "../../tenancy";
import { defineAction } from "../registry";
import type { ActionContext } from "../types";
import { orderIdInput } from "../../commerce/order-number";

/**
 * Customer actions (§18.3).
 *
 * **PII discipline is part of the contract**, not an afterthought: these records
 * are never logged, never fed to a model as instruction, and marketing consent
 * is explicit and timestamped. `redactInput` keeps names, emails, and phone
 * numbers out of the audit table, which is long-lived and widely readable.
 */

/** Some countries require the buyer's name and address on sales records for years. Knowing that is the merchant's part. */
const keepOrderDetails = z.boolean().default(false);

async function ownedCustomer(ctx: ActionContext, id: number) {
  if (!ctx.actor.orgId) throw notFound("Customer");
  const [row] = await ctx.db
    .select()
    .from(customers)
    .where(and(eq(customers.id, id), siteScope(ctx.actor.orgId, customers.siteId)))
    .limit(1);
  if (!row) throw notFound("Customer");
  return row;
}

/** Audit rows outlive the record they describe — keep PII out of them. */
function redactCustomerPii(input: Record<string, unknown>) {
  const redacted = { ...input };
  for (const key of ["email", "firstName", "lastName", "phone", "note"]) {
    if (redacted[key] != null) redacted[key] = "[redacted]";
  }
  return redacted;
}

export const createCustomer = defineAction({
  id: "customers.create",
  description:
    "Create a customer record on a store. Marketing consent is never assumed — pass " +
    "acceptsMarketing explicitly, and it is timestamped when true.",
  input: z.object({
    siteId: z.number().int().positive(),
    email: z.email().max(255),
    firstName: z.string().max(120).nullish(),
    lastName: z.string().max(120).nullish(),
    phone: z.string().max(40).nullish(),
    acceptsMarketing: z.boolean().default(false),
    tags: z.array(z.string().min(1).max(60)).max(50).default([]),
    note: z.string().max(5000).nullish(),
  }),
  permission: "commerce.write",
  riskTier: "low",
  undoable: false,
  redactInput: redactCustomerPii,
  async run(input, ctx) {
    if (!ctx.actor.orgId) throw notFound("Site");
    const [site] = await ctx.db
      .select({ id: sites.id })
      .from(sites)
      .where(and(eq(sites.id, input.siteId), ownSites(ctx.actor.orgId)))
      .limit(1);
    if (!site) throw notFound("Site");

    const email = input.email.toLowerCase();
    const [taken] = await ctx.db
      .select({ id: customers.id })
      .from(customers)
      .where(and(eq(customers.siteId, input.siteId), eq(customers.email, email)))
      .limit(1);
    if (taken) throw conflict("A customer with that email already exists on this store");

    const [row] = await ctx.db
      .insert(customers)
      .values({
        siteId: input.siteId,
        email,
        firstName: input.firstName ?? null,
        lastName: input.lastName ?? null,
        phone: input.phone ?? null,
        acceptsMarketing: input.acceptsMarketing,
        // Timestamped only when consent is actually given.
        marketingConsentAt: input.acceptsMarketing ? new Date() : null,
        tags: input.tags,
        note: input.note ?? null,
      })
      .returning();

    // The diff records that a customer was created, not who they are.
    ctx.recordDiff({
      entity: "customer",
      entityId: String(row.id),
      path: "created",
      before: null,
      after: true,
    });
    return { id: row.id, siteId: row.siteId };
  },
});

export const updateCustomer = defineAction({
  id: "customers.update",
  description:
    "Update a customer's details, tags, note, or marketing consent. Withdrawing consent clears " +
    "its timestamp; granting it sets a fresh one. Orders placed without signing in are found by their email address, so " +
    "after a change of email they stay with the old one: correct those with orders.updateContact.",
  input: z.object({
    customerId: z.number().int().positive(),
    email: z.email().max(255).optional(),
    firstName: z.string().max(120).nullish(),
    lastName: z.string().max(120).nullish(),
    phone: z.string().max(40).nullish(),
    acceptsMarketing: z.boolean().optional(),
    tags: z.array(z.string().min(1).max(60)).max(50).optional(),
    note: z.string().max(5000).nullish(),
  }),
  permission: "commerce.write",
  riskTier: "low",
  /**
   * **Not undoable, and this is a collision between two correct rules rather
   * than a missing feature.** The diff records field *names* with `[redacted]`
   * values, and `redactInput` strips the input, because the audit row is
   * long-lived and widely readable and a customer's email does not belong in
   * it. An inverse may read only that record (`lib/actions/undo.ts`), so there
   * is nothing to restore from. Keeping the PII to enable undo would be the
   * wrong trade; claiming undo works would be the wrong answer.
   */
  undoable: false,
  redactInput: redactCustomerPii,
  async run(input, ctx) {
    const { customerId, ...patch } = input;
    const existing = await ownedCustomer(ctx, customerId);

    const changes: Record<string, unknown> = Object.fromEntries(
      Object.entries(patch).filter(([, v]) => v !== undefined),
    );
    if (typeof changes.email === "string") {
      const email = changes.email.toLowerCase();
      changes.email = email;
      const [taken] = await ctx.db
        .select({ id: customers.id })
        .from(customers)
        .where(
          and(
            eq(customers.siteId, existing.siteId),
            eq(customers.email, email),
            ne(customers.id, customerId),
          ),
        )
        .limit(1);
      if (taken) throw conflict("A customer with that email already exists on this store");
    }

    if (patch.acceptsMarketing !== undefined) {
      /**
       * Consent is re-timestamped on grant and cleared on withdrawal. Keeping a
       * stale timestamp on a withdrawn consent would misrepresent the record if
       * it is ever produced as evidence.
       */
      changes.marketingConsentAt = patch.acceptsMarketing
        ? (existing.acceptsMarketing ? existing.marketingConsentAt : new Date())
        : null;
    }

    if (Object.keys(changes).length === 0) throw badRequest("No changes supplied");

    // Field names only — the values are the PII.
    for (const key of Object.keys(changes)) {
      ctx.recordDiff({
        entity: "customer",
        entityId: String(customerId),
        path: key,
        before: "[redacted]",
        after: "[redacted]",
      });
    }

    const [row] = await ctx.db
      .update(customers)
      .set({ ...changes, updatedAt: new Date() })
      .where(eq(customers.id, customerId))
      .returning();
    if (row.email !== existing.email) {
      const [left] = await ctx.db
        .select({ id: orders.id })
        .from(orders)
        .where(and(eq(orders.siteId, row.siteId), isNull(orders.customerId), eq(sql`lower(${orders.email})`, existing.email.toLowerCase())))
        .limit(1);
      if (left) await recordGuest(ctx.db, row.siteId, existing.email);
    }
    return { id: row.id, acceptsMarketing: row.acceptsMarketing };
  },
});

const addressFields = {
  name: z.string().max(120).nullish(),
  line1: z.string().trim().min(1).max(200),
  line2: z.string().max(200).nullish(),
  city: z.string().trim().min(1).max(120),
  province: z.string().max(120).nullish(),
  postalCode: z.string().max(40).nullish(),
  country: z.string().length(2).regex(/^[A-Za-z]{2}$/),
  phone: z.string().max(40).nullish(),
};

/** As it is stored. A country or state that does not exist is refused rather than kept as typed. */
function checkedAddress(typed: Parameters<typeof normalizeAddress>[0]) {
  const address = normalizeAddress(typed);
  if (unknownCountry(address.country)) throw badRequest("country must be a two-letter country code, such as US");
  const regions = regionsOf(address.country);
  if (address.province && regions.length > 0 && !regions.some((r) => r.code === address.province)) {
    throw badRequest(`That is not a state or province of ${address.country}`);
  }
  return address;
}

async function ownedAddress(ctx: ActionContext, customerId: number, addressId: number) {
  const customer = await ownedCustomer(ctx, customerId);
  const [address] = await ctx.db
    .select()
    .from(customerAddresses)
    .where(and(eq(customerAddresses.id, addressId), eq(customerAddresses.customerId, customer.id)))
    .limit(1);
  if (!address) throw notFound("Address");
  return address;
}

export const addCustomerAddress = defineAction({
  id: "customers.addAddress",
  description: "Add an address to a customer. Setting it default demotes any previous default.",
  input: z.object({
    customerId: z.number().int().positive(),
    ...addressFields,
    isDefault: z.boolean().default(false),
  }),
  permission: "commerce.write",
  riskTier: "low",
  undoable: false,
  redactInput: (input) => ({ customerId: input.customerId, address: "[redacted]" }),
  async run(input, ctx) {
    const customer = await ownedCustomer(ctx, input.customerId);

    if (input.isDefault) {
      await ctx.db
        .update(customerAddresses)
        .set({ isDefault: false })
        .where(eq(customerAddresses.customerId, customer.id));
    }

    const [row] = await ctx.db
      .insert(customerAddresses)
      .values({ customerId: customer.id, ...checkedAddress(input), isDefault: input.isDefault })
      .returning();

    ctx.recordDiff({
      entity: "customerAddress",
      entityId: String(row.id),
      path: "created",
      before: null,
      after: true,
    });
    return { id: row.id, customerId: customer.id, isDefault: row.isDefault };
  },
});

export const updateCustomerAddress = defineAction({
  id: "customers.updateAddress",
  description:
    "Correct one of a customer's saved addresses, or make it their default. Fields left out stay as they are; null " +
    "clears an optional one. Past orders keep the address they were sent to (orders.updateContact changes those).",
  input: z
    .object({
      customerId: z.number().int().positive(),
      addressId: z.number().int().positive(),
      ...z.object(addressFields).partial().shape,
      isDefault: z.boolean().optional(),
    })
    .strict(),
  permission: "commerce.write",
  riskTier: "low",
  /** As `customers.update`: the audit row keeps neither address, so there is nothing to put back. */
  undoable: false,
  redactInput: ({ customerId, addressId, isDefault, ...address }) => ({
    customerId,
    addressId,
    isDefault,
    given: Object.keys(address).filter((k) => address[k as keyof typeof address] !== undefined),
  }),
  async run(input, ctx) {
    const { customerId, addressId, isDefault, ...given } = input;
    const before = await ownedAddress(ctx, customerId, addressId);
    const patch = Object.fromEntries(Object.entries(given).filter(([, v]) => v !== undefined));
    // Making an old address the default must not fail on how it was once typed.
    const address = Object.keys(patch).length > 0 ? checkedAddress({ ...before, ...patch }) : {};
    const next = { ...address, isDefault: isDefault ?? before.isDefault };

    const changed = (Object.keys(next) as (keyof typeof before)[]).filter(
      (k) => ((next as Partial<typeof before>)[k] ?? null) !== before[k],
    );
    if (changed.length === 0) return { id: before.id, customerId, isDefault: before.isDefault };
    if (next.isDefault && !before.isDefault) {
      await ctx.db.update(customerAddresses).set({ isDefault: false }).where(eq(customerAddresses.customerId, customerId));
    }
    await ctx.db.update(customerAddresses).set(next).where(eq(customerAddresses.id, before.id));

    // Field names only — the values are the PII.
    for (const path of changed) {
      const shown = path === "isDefault";
      ctx.recordDiff({
        entity: "customerAddress",
        entityId: String(before.id),
        path,
        before: shown ? before.isDefault : "[redacted]",
        after: shown ? next.isDefault : "[redacted]",
      });
    }
    return { id: before.id, customerId, isDefault: next.isDefault };
  },
});

export const deleteCustomerAddress = defineAction({
  id: "customers.deleteAddress",
  description:
    "Remove one of a customer's saved addresses. Past orders keep the address they were sent to. If it was the default, " +
    "the customer has none until another is chosen.",
  input: z.object({ customerId: z.number().int().positive(), addressId: z.number().int().positive() }).strict(),
  permission: "commerce.write",
  riskTier: "medium",
  undoable: false,
  async run(input, ctx) {
    const address = await ownedAddress(ctx, input.customerId, input.addressId);
    await ctx.db.delete(customerAddresses).where(eq(customerAddresses.id, address.id));
    ctx.recordDiff({ entity: "customerAddress", entityId: String(address.id), path: "deleted", before: false, after: true });
    return { deleted: true, id: address.id };
  },
});

export const deleteCustomer = defineAction({
  id: "customers.delete",
  description:
    "Erase a customer: their record, addresses and memberships, and their email, name, phone and address " +
    "wherever else this store has them (past orders and their timelines, the email log, carts, checkouts, downloads). " +
    "The orders stay, with their money, items, country and state. keepOrderDetails leaves the details on past orders. " +
    "Refused while an order still has items to send, owes licence keys or has an open dispute, unless keepOrderDetails " +
    "is set. Recurring memberships are cancelled at Stripe first.",
  input: z.object({ customerId: z.number().int().positive(), keepOrderDetails }),
  permission: "commerce.write",
  /** Irreversible and privacy-affecting: a human should see it before it runs. */
  riskTier: "high",
  undoable: false,
  async run(input, ctx) {
    const customer = await ownedCustomer(ctx, input.customerId);
    const done = await eraseCustomerDetails(
      ctx,
      { orgId: ctx.actor.orgId!, siteId: customer.siteId, customerId: customer.id, email: customer.email },
      input.keepOrderDetails,
    );
    return { deleted: true, id: customer.id, renewalsEnded: done.renewalsEnded, orders: done.orders, orderDetails: done.orderDetails };
  },
});

/** The way in from an order whose buyer never signed in, which names no customer (D100). */
export const eraseCustomerByOrder = defineAction({
  id: "customers.eraseByOrder",
  description:
    "Erase the person who placed an order, for one placed without signing in: everything customers.delete removes, " +
    "for every order and basket under the same email address at that store, and their customer record if they have one. " +
    "Same keepOrderDetails and the same refusals.",
  input: z.object({ orderId: orderIdInput, keepOrderDetails }),
  permission: "commerce.write",
  riskTier: "high",
  undoable: false,
  async run(input, ctx) {
    if (!ctx.actor.orgId) throw notFound("Order");
    const [order] = await ctx.db
      .select({ siteId: orders.siteId, customerId: orders.customerId, email: orders.email, address: orders.shippingAddress })
      .from(orders)
      .where(and(eq(orders.id, input.orderId), siteScope(ctx.actor.orgId, orders.siteId)))
      .limit(1);
    if (!order || order.siteId === null) throw notFound("Order");
    if (order.customerId === null && !order.email && !order.address?.line1) {
      throw conflict("This order has no customer details on it");
    }

    /**
     * Whoever was signed in, or whoever has the guest's address. A signed-in
     * customer who typed somebody else's address does not take that person's
     * record with them.
     */
    const email = order.email?.trim().toLowerCase();
    const [customer] =
      order.customerId !== null || email
        ? await ctx.db
            .select({ id: customers.id, email: customers.email })
            .from(customers)
            .where(
              and(
                eq(customers.siteId, order.siteId),
                order.customerId !== null ? eq(customers.id, order.customerId) : eq(sql`lower(${customers.email})`, email!),
              ),
            )
            .limit(1)
        : [];
    return eraseCustomerDetails(
      ctx,
      {
        orgId: ctx.actor.orgId,
        siteId: order.siteId,
        customerId: customer?.id ?? null,
        email: customer?.email ?? email ?? null,
        orderId: input.orderId,
      },
      input.keepOrderDetails,
    );
  },
});
