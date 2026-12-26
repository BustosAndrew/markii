import { desc, eq } from "drizzle-orm";
import { NextResponse } from "next/server";
import { pagination } from "@/lib/api";
import { orgHandler } from "@/lib/auth/handler";
import { billingConfigured, listInvoices } from "@/lib/billing/stripe-billing";
import { db, feeAssessments, organizations } from "@/lib/db";

/**
 * `GET /api/billing/invoices` (§17).
 *
 * **Two different things, kept apart because they mean different things.**
 *
 * `invoices` are Stripe's — real demands for payment, with real numbers and a
 * hosted PDF. They cover the **subscription**.
 *
 * `assessments` are the closed-period threshold-fee ledger: what each period
 * *measured*, with the inputs that produced it. They are **not invoices**.
 * Merging them into one list under an `invoices` key would claim money had been
 * demanded that has not been.
 *
 * **Threshold-fee invoicing is built** (`lib/billing/fee-invoice.ts`,
 * `billing.invoiceAssessments`, scheduled monthly by §25), so `invoiced` is
 * genuinely both values now and an invoice *cites* these rows rather than
 * replacing them — `stripeInvoiceItemId` is the link. This comment claimed the
 * opposite for weeks after it shipped, directly above code that already reported
 * three settled/pending states; that is the one-directional staleness `CLAUDE.md`
 * warns about, in the code rather than the docs.
 *
 * A null `stripeInvoiceItemId` on an invoiced row means **settled at nothing
 * owed**, not unbilled — the merchant was under their threshold. `invoiced`
 * alone cannot express that, which is why both are returned.
 */
export const GET = orgHandler(
  async (req, { orgId }) => {
    const sp = new URL(req.url).searchParams;
    const { page, limit, offset } = pagination(sp);

    const rows = await db
      .select()
      .from(feeAssessments)
      .where(eq(feeAssessments.orgId, orgId))
      .orderBy(desc(feeAssessments.periodStart))
      .limit(limit)
      .offset(offset);

    const [org] = await db
      .select({ customerId: organizations.stripeCustomerId })
      .from(organizations)
      .where(eq(organizations.id, orgId))
      .limit(1);

    const invoices = await fetchInvoices(org?.customerId ?? null, limit);

    return NextResponse.json({
      assessments: rows.map((r) => ({
        id: r.id,
        periodStart: r.periodStart.toISOString(),
        periodEnd: r.periodEnd.toISOString(),
        planId: r.planId,
        productClass: r.productClass,
        currency: r.currency,
        thresholdMinor: r.thresholdMinor,
        overageRateBps: r.overageRateBps,
        yearNetSalesMinor: r.yearNetSalesMinor,
        periodNetSalesMinor: r.periodNetSalesMinor,
        billableMinor: r.billableMinor,
        feeMinor: r.feeMinor,
        /** Already taken out of the period's sales (D59), so not on any invoice. */
        takenAtSaleMinor: r.takenAtSaleMinor,
        /** The formula's own inputs — "why this number" answered from the row. */
        workings: r.workings,
        recordCount: r.recordCount,
        invoiced: r.invoiced,
        /**
         * Null on an invoiced assessment means "settled, nothing owed" — the
         * merchant was under their threshold. That is a different state from
         * unbilled, and `invoiced` alone cannot express it.
         */
        stripeInvoiceItemId: r.stripeInvoiceItemId,
        invoicedAt: r.invoicedAt?.toISOString() ?? null,
        closedAt: r.closedAt.toISOString(),
      })),
      total: rows.length,
      page,
      limit,
      invoices: invoices.list,
      invoicesState: invoices.state,
      /**
       * Said plainly next to the assessments, because they carry money-shaped
       * numbers that a screen could easily render as amounts owed. An assessment
       * is a measurement **until** `invoiced` — the two states now genuinely
       * both occur, so this reports which rather than asserting one.
       */
      assessmentsState: assessmentsState(rows),
    });
  },
  { permission: "billing.read" },
);

/**
 * Whether the assessments on this page have been billed.
 *
 * Reported rather than asserted. Before `billing.invoiceAssessments` existed
 * this was always "measurement only"; now a period can be billed, settled at
 * zero, or still pending, and a screen that assumed any one of them would
 * mislabel the other two.
 */
function assessmentsState(rows: { invoiced: boolean; feeMinor: number }[]) {
  if (rows.length === 0) return null;
  const pending = rows.filter((r) => !r.invoiced);
  if (pending.length === 0) {
    return {
      code: "billed" as const,
      message: "Every assessment shown has been settled — taken from sales, billed, or closed at nothing owed.",
    };
  }
  const owing = pending.filter((r) => r.feeMinor > 0).length;
  return {
    code: "pending" as const,
    message:
      `${pending.length} assessment(s) here are measurements, not yet billed` +
      (owing ? `; ${owing} carry a fee that has not been raised.` : " and none carry a fee."),
    resolution: owing ? "Raise them with billing.invoiceAssessments." : undefined,
  };
}

/** Stripe's invoices, with the three outcomes kept distinct rather than collapsed to an empty list. */
async function fetchInvoices(customerId: string | null, limit: number) {
  if (!billingConfigured()) {
    return {
      list: [],
      state: {
        code: "configuration_required" as const,
        message: "No invoices — Stripe Billing is not connected, so nothing has been billed.",
        resolution:
          "This deployment needs additional platform configuration. Contact your Markii admin.",
      },
    };
  }
  if (!customerId) {
    /**
     * Not an error, and not the same as "no invoices": this org has never
     * subscribed, so Stripe has nothing to return. An empty list with no state
     * would read as "you have been billed nothing", which is true but says
     * nothing about why.
     */
    return {
      list: [],
      state: {
        code: "not_subscribed" as const,
        message: "No subscription has ever been started, so no invoice exists.",
      },
    };
  }

  const res = await listInvoices(customerId, limit);
  if (!res.ok) {
    /**
     * Soft-fail. The assessments above are local and still worth returning; a
     * Stripe outage should not blank the whole billing history.
     */
    return {
      list: [],
      state: { code: "unavailable" as const, message: res.message },
    };
  }
  return { list: res.invoices, state: null };
}
