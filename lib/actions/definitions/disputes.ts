import { and, eq } from "drizzle-orm";
import { z } from "zod";
import { ApiError, conflict, notFound } from "../../api";
import { disputes, orderEvents, type Dispute } from "../../db";
import { getIntegration } from "../../integrations";
import { accountForPayment } from "../../payments/accounts";
import {
  ALL_TEXT_MAX, EVIDENCE, EVIDENCE_FIELDS, evidenceMax, FILE_FIELDS, isFile, type Evidence, type EvidenceField,
} from "../../payments/dispute-evidence";
import { disputeState, REPLY_BLOCKS, replyBlock } from "../../payments/dispute-state";
import { ownDisputes } from "../../payments/disputes";
import { readEvidenceFile, readLiveDispute, writeEvidence } from "../../payments/stripe-disputes";
import { limitLabel, MAX_EVIDENCE_BYTES } from "../../upload-limits";
import { defineAction } from "../registry";
import type { ActionContext } from "../types";

/**
 * Replying to a customer's dispute (§20, D165).
 *
 * The bank takes **one** reply and no corrections, so sending it is a person's
 * decision with a fresh second factor, and a token or an agent can only prepare it.
 * Both stay open on a billing hold: the bank's deadline does not wait for Markii's bill.
 */

const evidence = z
  .object(
    Object.fromEntries(
      EVIDENCE_FIELDS.map((f) => [
        f,
        isFile(f)
          ? z.string().trim().regex(/^(file_[A-Za-z0-9]+)?$/, `${EVIDENCE[f].label} is not a file that was uploaded for a dispute`).optional()
          : z.string().trim().max(evidenceMax(f), `${EVIDENCE[f].label} can be ${evidenceMax(f).toLocaleString("en-US")} characters at most`).optional(),
      ]),
    ) as Record<EvidenceField, z.ZodOptional<z.ZodString>>,
  )
  .strict()
  .refine((e) => textLength(e) <= ALL_TEXT_MAX, `All the text together can be ${ALL_TEXT_MAX.toLocaleString("en-US")} characters at most`);

const input = z.object({ disputeId: z.string().regex(/^[a-z]+_[A-Za-z0-9_]+$/), evidence }).strict();

const textLength = (e: Evidence) =>
  EVIDENCE_FIELDS.reduce((n, f) => n + (isFile(f) ? 0 : (e[f]?.length ?? 0)), 0);

/**
 * Only which fields: the evidence is a customer's name, address and messages, and
 * the change history outlives the reason for having them.
 */
const redactInput = (i: z.infer<typeof input>) => ({ disputeId: i.disputeId, evidence: Object.keys(i.evidence) });

async function open(ctx: ActionContext, disputeId: string): Promise<{ row: Dispute; account: string }> {
  if (!ctx.actor.orgId) throw notFound("Dispute");
  const [row] = await ctx.db
    .select()
    .from(disputes)
    .where(and(eq(disputes.id, disputeId), ownDisputes(ctx.actor.orgId)))
    .limit(1)
    .for("update");
  if (!row) throw notFound("Dispute");
  const block = replyBlock(row);
  if (block) throw conflict(REPLY_BLOCKS[block], { reason: block });
  const account = accountForPayment(await getIntegration(ctx.actor.orgId, "stripe", ctx.db), row.stripeAccountId);
  if (!account) {
    throw conflict("Stripe is not connected, so Markii cannot send this. Reply in Stripe, or connect it again on the Payments page.", {
      reason: "stripe_not_connected",
    });
  }
  return { row, account };
}

const fromStripe = (reason: string) => new ApiError("UPSTREAM_ERROR", 502, `Stripe did not accept this: ${reason}`);

export const saveEvidence = defineAction({
  id: "disputes.saveEvidence",
  description:
    "Save a draft of the evidence for a customer's dispute, without sending it. Give only the fields to change: a blank " +
    "one is cleared and one left out is kept. File fields take the id an upload returned. The draft is kept in Stripe, on " +
    "the merchant's account. Read the dispute's evidence first: it says which fields matter for the reason given and what " +
    "the store already recorded. State only facts the store can prove. disputes.submitEvidence sends it.",
  input,
  permission: "commerce.write",
  riskTier: "medium",
  openOnBillingHold: true,
  /** Stripe holds the draft, and what it said before is deliberately not recorded. */
  undoable: false,
  redactInput,
  async run({ disputeId, evidence }, ctx) {
    const { account } = await open(ctx, disputeId);
    const fields = Object.keys(evidence);
    if (fields.length === 0) throw conflict("There is nothing to save.");
    ctx.recordDiff({ entity: "dispute", entityId: disputeId, path: "draft", before: null, after: fields });
    if (ctx.dryRun) return { disputeId, saved: fields };

    const saved = await writeEvidence({ account, disputeId, evidence, submit: false });
    if (!saved.ok) {
      throw saved.unknown
        ? new ApiError("UPSTREAM_ERROR", 502, "Stripe did not answer, so the draft may not be saved. Try again.")
        : fromStripe(saved.reason);
    }
    return { disputeId, saved: fields };
  },
});

export const submitEvidence = defineAction({
  id: "disputes.submitEvidence",
  description:
    "Send the reply to a customer's dispute to their bank, through Stripe. **It can be sent once and never changed**, and " +
    "Stripe may charge a fee for it that it gives back if the merchant wins. Fields given here replace the draft's; " +
    "everything else in the draft is sent too. A person has to approve this.",
  input,
  permission: "commerce.write",
  riskTier: "high",
  /** It cannot be taken back, and it decides who keeps the money. */
  requiresStepUp: true,
  openOnBillingHold: true,
  undoable: false,
  redactInput,
  async run({ disputeId, evidence }, ctx) {
    const { row, account } = await open(ctx, disputeId);
    ctx.recordDiff({ entity: "dispute", entityId: disputeId, path: "reply", before: null, after: "sent" });
    if (ctx.dryRun) return { disputeId, state: disputeState(row.status) };

    /** Asked first: the reply may have been made in Stripe a moment ago, or here by a request whose answer was lost. */
    const live = await readLiveDispute(account, disputeId);
    if (!live.ok) throw live.unknown ? noAnswer("Nothing was sent.") : fromStripe(live.reason);
    const block = live.dispute.replied ? "waiting" : replyBlock(live.dispute);
    if (block) throw conflict(REPLY_BLOCKS[block], { reason: block });

    /** What Stripe fills in by itself is not a reply. */
    const all: Evidence = { ...(live.dispute.drafted ? live.dispute.evidence : {}), ...evidence };
    const given = EVIDENCE_FIELDS.filter((f) => all[f]);
    if (given.length === 0) throw conflict("Add some evidence first. An empty reply loses the dispute.", { reason: "empty" });
    if (textLength(all) > ALL_TEXT_MAX) throw conflict(`All the text together can be ${ALL_TEXT_MAX.toLocaleString("en-US")} characters at most.`);
    await checkFiles(account, all);

    /** To the second, as Stripe's own times are. An event it made before this must not bring the old status back. */
    const asked = new Date(Math.floor(Date.now() / 1000) * 1000);
    const sent = await writeEvidence({ account, disputeId, evidence, submit: true });
    let status = sent.ok ? sent.status : null;
    if (!sent.ok) {
      if (!sent.unknown) throw fromStripe(sent.reason);
      const after = await readLiveDispute(account, disputeId);
      if (!after.ok) throw noAnswer("We do not know whether your reply was sent. Look at the payment in Stripe before trying again.");
      if (!after.dispute.replied) throw noAnswer("Your reply was not sent. Try again.");
      status = after.dispute.status;
    }

    await ctx.db
      .update(disputes)
      .set({ status: status!, replied: true, lastEventAt: asked > row.lastEventAt ? asked : row.lastEventAt, updatedAt: new Date() })
      .where(eq(disputes.id, disputeId));
    if (row.orderId) {
      await ctx.db.insert(orderEvents).values({
        orderId: row.orderId,
        type: "note",
        message: "The reply to the dispute was sent from Markii. The bank is deciding.",
        data: { dispute: disputeId, status, evidence: given },
        visibility: "internal",
        actorType: ctx.actor.type,
        actorId: ctx.actor.id,
        actorLabel: `${ctx.actor.type}:${ctx.actor.id}`,
        invocationId: ctx.invocationId,
      });
    }
    return { disputeId, state: disputeState(status!) };
  },
});

const noAnswer = (what: string) => new ApiError("UPSTREAM_ERROR", 502, `Stripe did not answer. ${what}`);

/** Stripe takes more than the bank does here and says nothing, so the size is checked before the one chance is used. */
async function checkFiles(account: string, e: Evidence): Promise<void> {
  const used = FILE_FIELDS.filter((f) => e[f]);
  const found = await Promise.all(used.map((f) => readEvidenceFile(account, e[f]!)));
  let total = 0;
  found.forEach((r, i) => {
    if (!r.ok) throw noAnswer("Nothing was sent.");
    if (!r.file) throw conflict(`"${EVIDENCE[used[i]].label}" is not a file on this Stripe account. Add it again.`, { reason: "file_missing" });
    total += r.file.sizeBytes;
  });
  if (total > MAX_EVIDENCE_BYTES) {
    throw conflict(`The files can be ${limitLabel(MAX_EVIDENCE_BYTES)} together at most. Remove one, or add smaller ones.`, { reason: "files_too_big" });
  }
}
