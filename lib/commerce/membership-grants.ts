import { z } from "zod";

/**
 * What one order line added to a membership, and what refunding it takes back
 * (§18.9). Pure, so the dates can be tested without a database.
 *
 * The record is written on the order's timeline when the membership is granted
 * (`data.tiers`), because the membership row holds only the total: one expiry,
 * with every purchase, renewal and manual grant folded into it. Without the
 * record a refund could only end the whole membership, including a year bought
 * in an earlier order.
 */
const isoDate = z.iso.datetime();

export const membershipGrantSchema = z.object({
  tierId: z.number().int(),
  tierName: z.string(),
  orderLineId: z.number().int(),
  /** Units bought. Each one adds the product's full period. */
  quantity: z.number().int().positive(),
  /** Where the bought time starts: the purchase, or the end of time already held. */
  startsAt: isoDate,
  /** Null for a membership that never expires. */
  endsAt: isoDate.nullable(),
  /** The membership held just before, when it was still running. */
  previous: z
    .object({
      endsAt: isoDate.nullable(),
      orderId: z.number().int().nullable(),
      source: z.enum(["purchase", "manual"]),
    })
    .nullable(),
});

export type MembershipGrant = z.infer<typeof membershipGrantSchema>;

/** The grants a timeline entry records. Entries from before 2026-12-22 have none. */
export function grantsIn(data: unknown): MembershipGrant[] {
  const tiers = (data as { tiers?: unknown } | null)?.tiers;
  if (!Array.isArray(tiers)) return [];
  return tiers.flatMap((t) => {
    const parsed = membershipGrantSchema.safeParse(t);
    return parsed.success ? [parsed.data] : [];
  });
}

/**
 * When a membership ends once some units of one grant are refunded. Null means
 * it never expires; a date at or before `now` means it is over.
 *
 * Only **unused** time comes off: days already enjoyed cannot be returned, and
 * taking them would eat into time another purchase paid for. It is subtracted
 * from today's expiry rather than restoring the old one, so a subscription
 * renewal that landed in between keeps the period it bought.
 */
export function endsAtAfterRefund(input: {
  endsAt: Date | null;
  grant: MembershipGrant;
  /** Units this refund returns. */
  units: number;
  /** Units of the same line returned by earlier refunds. */
  unitsBefore: number;
  now: Date;
}): Date | null {
  const { endsAt, grant, units, unitsBefore, now } = input;

  if (grant.endsAt === null) {
    // It never expired before this purchase either, or a unit is still paid for.
    if (grant.previous?.endsAt === null || units + unitsBefore < grant.quantity) return endsAt;
    return grant.previous?.endsAt ? new Date(grant.previous.endsAt) : now;
  }

  // Something later made it permanent, and that was not refunded.
  if (endsAt === null) return null;

  const from = Date.parse(grant.startsAt);
  const perUnit = (Date.parse(grant.endsAt) - from) / grant.quantity;
  const to = Date.parse(grant.endsAt) - perUnit * unitsBefore;
  const unused = Math.max(0, to - Math.max(from, now.getTime()));
  return new Date(endsAt.getTime() - Math.min(unused, perUnit * units));
}
