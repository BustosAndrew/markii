/**
 * Apportioning an order-level amount across lines (§18.7).
 *
 * A whole-order discount or a flat tax rate has no natural per-line value — but a
 * refund does. "Refund two of the three mugs" has to know what share of the
 * £10-off code and the VAT belonged to those two units, and there is no such
 * number until one is chosen. Where there **is** one, it is used instead: a code
 * for one product is on that product's lines (`spreadDiscounts`), and Stripe Tax
 * says what each line was taxed (`tax-lines.ts`).
 *
 * So these are **allocations**, and the property that makes them safe is that
 * they sum **exactly** to the amount they divide. An allocation that loses a
 * penny to rounding is a refund that returns the wrong money, and refunding
 * every line of an order would then not add up to the order.
 *
 * Integer minor units throughout; no float arithmetic anywhere (D31).
 */

/**
 * Splits `amountMinor` across `weights` in proportion, losing nothing.
 *
 * Largest-remainder apportionment: floor each share, then hand the leftover
 * units to the lines with the largest fractional remainders. Ties break toward
 * the larger weight and then the lower index, so the same inputs always produce
 * the same split — a refund recomputed during a dispute must not disagree with
 * the one that was issued.
 *
 * `amountMinor` must be non-negative; weights must be non-negative.
 *
 * `step` is the currency's `chargeStep` (D136): shares are multiples of it, so a
 * króna line never gets half a króna off that could not be refunded. An amount that
 * is not itself a multiple is split to the unit, since losing none of it comes first.
 *
 * When every weight is zero there is no proportion to respect — a fully
 * discounted order with tax on shipping, say. The amount is then spread as
 * evenly as it divides, remainder to the earliest lines, rather than dropped:
 * money that vanishes here reappears as an order whose lines do not sum to it.
 */
export function allocate(amountMinor: number, weights: number[], step = 1): number[] {
  if (step > 1 && amountMinor % step === 0) return allocate(amountMinor / step, weights).map((n) => n * step);
  if (!Number.isInteger(amountMinor) || amountMinor < 0) {
    throw new Error(`allocate: amountMinor must be a non-negative integer, got ${amountMinor}`);
  }
  if (weights.some((w) => !Number.isInteger(w) || w < 0)) {
    throw new Error("allocate: weights must be non-negative integers");
  }
  if (weights.length === 0) {
    if (amountMinor !== 0) throw new Error("allocate: cannot split a non-zero amount across zero lines");
    return [];
  }
  if (amountMinor === 0) return weights.map(() => 0);

  const total = weights.reduce((s, w) => s + w, 0);

  if (total === 0) {
    const base = Math.floor(amountMinor / weights.length);
    const shares = weights.map(() => base);
    for (let i = 0; i < amountMinor - base * weights.length; i++) shares[i] += 1;
    return shares;
  }

  // Remainders compared as integers (`amount × weight mod total`) rather than as
  // fractions, so no float ever decides who gets the extra penny. BigInt, because a
  // rupiah amount times a rupiah line is past what a number holds exactly.
  const products = weights.map((w) => BigInt(amountMinor) * BigInt(w));
  const shares = products.map((p) => Number(p / BigInt(total)));
  const remainders = products.map((p) => Number(p % BigInt(total)));
  let leftover = amountMinor - shares.reduce((s, n) => s + n, 0);

  const order = weights
    .map((w, i) => ({ i, w, r: remainders[i] }))
    .sort((a, b) => b.r - a.r || b.w - a.w || a.i - b.i);

  for (let k = 0; leftover > 0; k = (k + 1) % order.length) {
    shares[order[k].i] += 1;
    leftover -= 1;
  }
  return shares;
}

/**
 * The share of a line's allocated amount owed to the units this refund takes.
 *
 * Used when a partial refund takes 2 of 3 units: the line's tax and discount
 * were allocated to the line as a whole, so a slice of them has to be found.
 *
 * It takes `alreadyRefunded` rather than just the units in hand, and that is
 * the whole point. Slicing each refund independently and rounding down strands
 * money: a tax of 10 across 3 units refunded 2-then-1 pays 6 + 3 = 9, and the
 * last penny is never returned to anyone. Computing the cumulative share and
 * subtracting what was already paid makes the final refund pick up the residue,
 * so refunding every unit of a line — in any number of steps, in any order —
 * always returns exactly the line's amount.
 *
 * `step` as in `allocate`: what one refund returns has to be an amount Stripe will send.
 */
export function shareOfUnits(
  lineAmountMinor: number,
  alreadyRefunded: number,
  units: number,
  lineQuantity: number,
  step = 1,
): number {
  if (lineQuantity <= 0) return 0;
  const cumulative = Math.min(alreadyRefunded + units, lineQuantity);
  const by = lineAmountMinor % step === 0 ? step : 1;
  const upTo = (n: number) => Math.floor((lineAmountMinor * n) / (lineQuantity * by)) * by;
  return upTo(cumulative) - upTo(Math.min(alreadyRefunded, lineQuantity));
}

/**
 * What each line got off, when a discount may cover only some of them.
 *
 * A code for one product comes off that product's lines and no others (§18.5).
 * Spread over the whole order instead, a half-price shirt refunds for more than
 * was paid for it and the full-price boots beside it for less.
 *
 * The narrow discounts are placed first and no line goes below zero, so when a
 * whole-order discount stacks on a line that is already free, its share moves to
 * the lines that still cost something. The shares sum to the discounts' total,
 * or to the order's when that is smaller.
 */
export function spreadDiscounts(
  discounts: { amountMinor: number; applies: boolean[] }[],
  lineTotals: number[],
  step = 1,
): number[] {
  const left = [...lineTotals];
  const place = (amountMinor: number, on: (i: number) => boolean): number => {
    while (amountMinor > 0) {
      const weights = lineTotals.map((t, i) => (on(i) && left[i] > 0 ? t : 0));
      if (weights.every((w) => w === 0)) break;
      // Each pass either places everything or fills a line, so this ends.
      allocate(amountMinor, weights, step).forEach((share, i) => {
        const taken = Math.min(share, left[i]);
        left[i] -= taken;
        amountMinor -= taken;
      });
    }
    return amountMinor;
  };

  const whole = (d: { applies: boolean[] }) => d.applies.every(Boolean);
  for (const d of [...discounts.filter((x) => !whole(x)), ...discounts.filter(whole)]) {
    place(place(d.amountMinor, (i) => d.applies[i]), () => true);
  }
  return lineTotals.map((t, i) => t - left[i]);
}

/**
 * The amounts frozen on each line, when every line has one and they still sum to
 * the total. Otherwise the total spread by weight, which is all a checkout opened
 * before 2026-12-23, or one built outside `priceCart`, can say.
 */
export function ownOrAllocated(totalMinor: number, own: (number | undefined)[], weights: number[], step = 1): number[] {
  const known = own.filter((n): n is number => n !== undefined);
  return known.length === weights.length && known.reduce((s, n) => s + n, 0) === totalMinor
    ? known
    : allocate(totalMinor, weights, step);
}
