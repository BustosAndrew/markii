import { count, desc, eq } from "drizzle-orm";
import { z } from "zod";
import { decimalMinor } from "@markii/renderer/money";
import { badRequest, dateRange, notFound } from "../../api";
import { customerListFilters, ordersByCustomer } from "../../commerce/customer-list";
import { csvText, exportRefusal, MAX_EXPORT_ROWS } from "../../csv";
import { customers, sites } from "../../db";
import { isTimeZone } from "../../time-zone";
import { defineAction } from "../registry";

/**
 * The customer list as a file (§18.3, D82).
 *
 * **An action, not a `GET` like the orders export**, for the reasons `store.export`
 * gives: every customer's personal data in one file is what a stolen session would
 * take first. So it is owner and administrator only, asks for a fresh second
 * factor, is refused to tokens and agents, and leaves an audit row saying who took
 * it and how many people were in it. The row never holds the file, or the search.
 */

const COLUMNS = [
  "id",
  "created_at",
  "store",
  "email",
  "first_name",
  "last_name",
  "phone",
  "accepts_marketing",
  "marketing_consent_at",
  "tags",
  "orders",
  "total_spent",
  "currency",
] as const;

/** Vercel refuses a response over 4.5 MB, and quoting it as JSON adds to it. */
const MAX_CSV_BYTES = 3_500_000;
const NARROW = "a shorter date range or one store";

export type CustomerExportResult = { fileName: string; customers: number; csv: string };

export const exportCustomers = defineAction({
  id: "customers.export",
  description:
    "Export the customer list as a CSV: name, email, phone, marketing consent, tags, order count and total " +
    "spent, filtered by store, search text and when they were first seen. Contains customers' personal data. Guest buyers have no customer " +
    "record; their emails are in the orders export. A person must do this. A dry run counts and returns no file.",
  input: z
    .object({
      siteId: z.number().int().positive().optional(),
      q: z.string().max(255).optional(),
      /** First seen, both days included. */
      from: z.iso.date().optional(),
      to: z.iso.date().optional(),
      /** The time zone those days are in; UTC without it. */
      tz: z.string().max(64).refine(isTimeZone, "Unknown time zone").optional(),
    })
    .strict(),
  permission: "store.export",
  riskTier: "high",
  /** An unpaid or closed account must still be able to take its data with it (D70). */
  openOnBillingHold: true,
  requiresStepUp: true,
  undoable: false,
  redactInput: (input) => ({ ...input, ...(input.q ? { q: "[redacted]" } : {}) }),
  redactResult: (result: CustomerExportResult) => ({ ...result, csv: "[not stored]" }),
  async run(input, ctx): Promise<CustomerExportResult> {
    const { orgId } = ctx.actor;
    if (!orgId) throw notFound("Organization");
    // The list's own reading of its dates, so the last day is whole in both.
    const days = new URLSearchParams();
    if (input.from) days.set("from", input.from);
    if (input.to) days.set("to", input.to);
    if (input.tz) days.set("tz", input.tz);
    const where = customerListFilters(orgId, { siteId: input.siteId, q: input.q?.trim(), ...dateRange(days) });

    const [found] = await ctx.db.select({ c: count() }).from(customers).where(where);
    const total = Number(found?.c ?? 0);
    if (total === 0) throw badRequest("No customers match, so there is nothing to export.");
    const refusal = exportRefusal(total, NARROW, "customers");
    if (refusal) throw badRequest(refusal);
    const fileName = `markii-customers-${new Date().toISOString().slice(0, 10)}.csv`;
    if (ctx.dryRun) return { fileName, customers: total, csv: "" };

    const rows = await ctx.db
      .select({ c: customers, store: sites.name })
      .from(customers)
      .innerJoin(sites, eq(sites.id, customers.siteId))
      .where(where)
      .orderBy(desc(customers.createdAt), desc(customers.id))
      .limit(MAX_EXPORT_ROWS);
    const bought = await ordersByCustomer(rows.map((r) => r.c.id), ctx.db);

    const csv = csvText(
      COLUMNS,
      rows.map(({ c, store }) => {
        const { ordersCount, spent } = bought.get(c.id) ?? { ordersCount: 0, spent: [] };
        return [
          c.id,
          c.createdAt.toISOString(),
          store,
          c.email,
          c.firstName,
          c.lastName,
          c.phone,
          c.acceptsMarketing,
          c.marketingConsentAt?.toISOString(),
          c.tags.join(", "),
          ordersCount,
          // One amount per currency, in the same order as the currencies beside them.
          spent.map((s) => decimalMinor(s.minor, s.currency)).join("; "),
          spent.map((s) => s.currency).join("; "),
        ];
      }),
    );
    if (Buffer.byteLength(JSON.stringify(csv)) > MAX_CSV_BYTES) {
      throw badRequest(`This export is too large to send. Narrow it with ${NARROW}.`);
    }
    ctx.recordDiff({ entity: "organization", entityId: orgId, path: "customersExported", before: null, after: rows.length });
    return { fileName, customers: rows.length, csv };
  },
});
