import { eq } from "drizzle-orm";
import { NextResponse } from "next/server";
import { invokeAction } from "@/lib/actions";
import { conflict, notFound } from "@/lib/api";
import { orgHandler } from "@/lib/auth/handler";
import { statusGrantsPlan } from "@/lib/billing/mirror";
import { addOnUnitAmountMinor } from "@/lib/billing/price-catalog";
import { addOnOnSale } from "@/lib/billing/stripe-billing";
import { db, organizations, type Organization } from "@/lib/db";
import { ADD_ON_MONTHLY_MINOR, entitlementsFor } from "@/lib/plans";

/**
 * `/api/billing/addons/:addon` (§17).
 *
 * Chargeback Assist is sold (D166). Agent Ops never will be: the agents it named are
 * part of every plan (D47), so it says so and refuses.
 */
const NAMES = { agentOps: "Agent Ops", chargebackAssist: "Chargeback Assist" } as const;
type Addon = keyof typeof NAMES;

function parseAddon(raw: string): Addon {
  if (Object.hasOwn(NAMES, raw)) return raw as Addon;
  throw notFound(`Add-on "${raw}"`);
}

/** Whether it can be bought right now, and why not. The last question asks Stripe, so it comes last. */
async function availability(org: Organization) {
  if (org.addOnChargebackAssist) return { code: "bought" as const, message: "You have this add-on." };
  if (entitlementsFor(org).addOns.chargebackAssist) return { code: "included" as const, message: "Part of your plan." };
  if (org.planGivenAt) {
    return { code: "not_on_sale" as const, message: "Not part of the plan Markii gives you. Contact us if you need it." };
  }
  if (!org.stripeSubscriptionId || !statusGrantsPlan(org.subscriptionStatus ?? "")) {
    return { code: "plan_needed" as const, message: "Choose a plan first. This is added to it." };
  }
  return (await addOnOnSale("chargebackAssist", org.subscriptionInterval ?? "month"))
    ? { code: "available" as const, message: "Billed with your plan." }
    : { code: "not_on_sale" as const, message: "Not available to buy yet." };
}

export const GET = orgHandler(
  async (_req, { params, orgId }) => {
    const key = parseAddon((await params).addon);
    const [org] = await db.select().from(organizations).where(eq(organizations.id, orgId)).limit(1);
    if (!org) throw notFound("Organization");
    const entitled = entitlementsFor(org).addOns[key];

    if (key === "agentOps") {
      return NextResponse.json({
        addon: key, label: NAMES[key], entitled, includedInPlan: false, purchased: false, pricing: null,
        availability: { code: "not_sold", message: "The agents are part of every plan, so there is nothing to buy." },
      });
    }
    const interval = org.subscriptionInterval ?? "month";
    return NextResponse.json({
      addon: key,
      label: NAMES[key],
      /** What gates read. Included by the plan and bought both land here. */
      entitled,
      includedInPlan: entitled && !org.addOnChargebackAssist,
      purchased: org.addOnChargebackAssist,
      pricing: {
        monthlyPriceMinor: ADD_ON_MONTHLY_MINOR[key],
        currency: "USD",
        /** Billed as often as the plan is, before tax. */
        interval,
        renewalMinor: addOnUnitAmountMinor(key, interval),
      },
      availability: await availability(org),
    });
  },
  { permission: "billing.read" },
);

/** `{ confirm: true }` buys it; without that, what it would cost. `billing.buyAddOn` does the work. */
export const POST = orgHandler(
  async (req, { params, session }) => {
    const key = parseAddon((await params).addon);
    if (key === "agentOps") throw conflict("Agent Ops is not for sale: the agents are part of every plan.", { reason: "not_sold" });
    const body = (await req.json().catch(() => ({}))) as { confirm?: unknown };
    return NextResponse.json(
      await invokeAction("billing.buyAddOn", { addOn: key, confirm: body?.confirm === true }, { actor: session.actor }),
    );
  },
  { permission: "billing.write", orgWide: true },
);

export const DELETE = orgHandler(
  async (_req, { params, session }) => {
    const key = parseAddon((await params).addon);
    if (key === "agentOps") throw conflict("Agent Ops is not for sale: the agents are part of every plan.", { reason: "not_sold" });
    return NextResponse.json(await invokeAction("billing.removeAddOn", { addOn: key }, { actor: session.actor }));
  },
  { permission: "billing.write", orgWide: true },
);
