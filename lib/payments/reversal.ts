/**
 * How much of a sale's net sales goes once `returnedMinor` of the `paidMinor` a
 * customer paid has gone back to them.
 *
 * In proportion, because a payment also carries tax and shipping, which were never
 * net sales (`docs/PRICING.md` §4.1) and which a bank's figure does not separate.
 * Never more than the sale: a disputed amount can exceed the charge.
 */
export function reversalDue(input: { netMinor: number; paidMinor: number; returnedMinor: number }): number {
  const { netMinor, paidMinor } = input;
  if (netMinor <= 0 || paidMinor <= 0 || input.returnedMinor <= 0) return 0;
  return Math.round((netMinor * Math.min(input.returnedMinor, paidMinor)) / paidMinor);
}
