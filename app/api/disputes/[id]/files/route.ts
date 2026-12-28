import { NextResponse } from "next/server";
import { ApiError, badRequest, conflict } from "@/lib/api";
import { orgHandler } from "@/lib/auth/handler";
import { getIntegration } from "@/lib/integrations";
import { accountForPayment } from "@/lib/payments/accounts";
import { REPLY_BLOCKS, replyBlock } from "@/lib/payments/dispute-state";
import { findDispute } from "@/lib/payments/disputes";
import { uploadEvidenceFile } from "@/lib/payments/stripe-disputes";
import { EVIDENCE_TYPES, limitLabel, MAX_EVIDENCE_BYTES } from "@/lib/upload-limits";

/** What a file is, from its first bytes. Its name and type are only what the browser said. */
function typeOf(bytes: Uint8Array): (typeof EVIDENCE_TYPES)[number] | null {
  const starts = (...b: number[]) => b.every((x, i) => bytes[i] === x);
  if (starts(0x25, 0x50, 0x44, 0x46)) return "application/pdf";
  if (starts(0xff, 0xd8, 0xff)) return "image/jpeg";
  if (starts(0x89, 0x50, 0x4e, 0x47)) return "image/png";
  return null;
}

/**
 * `POST /api/disputes/:id/files` (§20, D165) — a file for the reply, straight to the
 * merchant's Stripe account. Markii keeps no copy. It is part of nothing until
 * `disputes.saveEvidence` or `submitEvidence` names its id.
 */
export const POST = orgHandler(
  async (req, { params, orgId }) => {
    const { dispute } = await findDispute(orgId, (await params).id);
    const block = replyBlock(dispute);
    if (block) throw conflict(REPLY_BLOCKS[block], { reason: block });
    const account = accountForPayment(await getIntegration(orgId, "stripe"), dispute.stripeAccountId);
    if (!account) throw conflict("Stripe is not connected. Connect it again on the Payments page.", { reason: "stripe_not_connected" });

    const file = (await req.formData().catch(() => null))?.get("file");
    if (!(file instanceof File)) throw badRequest('multipart field "file" is required');
    if (file.size === 0) throw badRequest("That file is empty.");
    if (file.size > MAX_EVIDENCE_BYTES) throw badRequest(`Files can be ${limitLabel(MAX_EVIDENCE_BYTES)} at most.`);
    const bytes = await file.arrayBuffer();
    const type = typeOf(new Uint8Array(bytes, 0, Math.min(8, bytes.byteLength)));
    if (!type) throw badRequest("Banks take only PDF, JPG and PNG files.");

    const sent = await uploadEvidenceFile(account, { name: file.name.slice(0, 200) || "file", type, bytes });
    if (!sent.ok) {
      throw new ApiError("UPSTREAM_ERROR", 502, sent.unknown ? "Stripe did not answer, so the file was not added. Try again." : `Stripe did not take this file: ${sent.reason}`);
    }
    return NextResponse.json(sent.file, { status: 201 });
  },
  { permission: "commerce.write", openOnBillingHold: true },
);
