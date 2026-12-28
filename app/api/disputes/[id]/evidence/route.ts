import { NextResponse } from "next/server";
import { orgHandler } from "@/lib/auth/handler";
import { getIntegration } from "@/lib/integrations";
import { accountForPayment } from "@/lib/payments/accounts";
import { evidenceFromRecords, recommendedEvidence, whatToShow } from "@/lib/payments/dispute-evidence";
import { saleRecords } from "@/lib/payments/dispute-records";
import { replyBlock } from "@/lib/payments/dispute-state";
import { findDispute } from "@/lib/payments/disputes";
import { readLiveDispute } from "@/lib/payments/stripe-disputes";

/**
 * `GET /api/disputes/:id/evidence` (§20, D165) — what was saved or sent, which Stripe
 * holds, and what this store's own records can add.
 *
 * `commerce.write`, though it only reads: it has the customer's address and the IP
 * addresses they downloaded from, and is of no use to someone who cannot reply.
 */
export const GET = orgHandler(
  async (_req, { params, orgId }) => {
    const { dispute } = await findDispute(orgId, (await params).id);
    const account = accountForPayment(await getIntegration(orgId, "stripe"), dispute.stripeAccountId);
    const live = account ? await readLiveDispute(account, dispute.id) : null;
    const known = live?.ok ? live.dispute : null;
    const facts = known ?? dispute;
    const block = known?.replied && replyBlock(known) === null ? "waiting" : replyBlock(facts);
    const { records, sold } = await saleRecords(dispute, account, known?.billing ?? { name: null, email: null, address: null });

    return NextResponse.json({
      /** Why Stripe's copy is missing: nothing can be saved or sent until it is back. */
      problem: known ? null : !account ? "stripe_not_connected" : "stripe_unavailable",
      block,
      pastDue: known?.pastDue ?? false,
      drafted: known?.drafted ?? false,
      saved: known?.evidence ?? {},
      files: known?.files ?? {},
      suggested: evidenceFromRecords(records),
      recommended: recommendedEvidence(facts.reason, sold),
      whatToShow: whatToShow(facts.reason, sold),
    });
  },
  { permission: "commerce.write" },
);
