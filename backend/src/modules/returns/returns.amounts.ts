/**
 * Refund maths for returns. Everything is done in whole paise so nothing drifts.
 *
 * What the customer paid for the goods is `subtotal - coupon discount`. Each line carries a share of that,
 * proportional to its price. Shipping and the platform fee are separate and are not part of the item amounts.
 */

export const toPaise = (rupees: number) => Math.round((rupees + Number.EPSILON) * 100);
export const fromPaise = (paise: number) => paise / 100;

export type AmountLine = {
  orderItemId: string;
  /** Price per unit at the time of the order, in rupees. */
  price: number;
  ordered: number;
  /** Units already held by other active return requests. */
  alreadyReturned: number;
  /** Rupees already fixed for those units. */
  alreadyAmount: number;
  /** Units in the request being priced (0 for lines that are not in it). */
  requested: number;
};

/** Paise the customer paid for `quantity` units of a line, after its share of the discount. */
function lineShare(price: number, quantity: number, subtotal: number, discount: number): number {
  if (subtotal <= 0) return 0;
  const net = subtotal - discount;
  return Math.round((toPaise(price) * quantity * net) / subtotal);
}

/** What the customer paid for one unit of a line (for showing it before they choose). */
export function unitRefund(price: number, subtotal: number, discount: number): number {
  return fromPaise(lineShare(price, 1, subtotal, discount));
}

/**
 * Prices a return request: rupees per line (only lines with `requested > 0`).
 * A line whose last units are returned gets whatever is left of its share, so the pieces of a line add up exactly.
 * When the request also completes the whole order, the last line absorbs the rounding so all returns together add up
 * to exactly `subtotal - discount`.
 */
export function priceReturnLines(lines: AmountLine[], discount: number): Map<string, number> {
  const subtotal = lines.reduce((sum, l) => sum + l.price * l.ordered, 0);
  const priced = new Map<string, number>(); // paise
  for (const line of lines) {
    if (line.requested <= 0) continue;
    const after = line.alreadyReturned + line.requested;
    const paise =
      after >= line.ordered
        ? lineShare(line.price, line.ordered, subtotal, discount) - toPaise(line.alreadyAmount)
        : lineShare(line.price, line.requested, subtotal, discount);
    priced.set(line.orderItemId, Math.max(paise, 0));
  }

  const completesOrder = lines.every((l) => l.alreadyReturned + l.requested >= l.ordered);
  if (completesOrder && priced.size > 0) {
    const net = toPaise(subtotal) - toPaise(discount);
    const before = lines.reduce((sum, l) => sum + toPaise(l.alreadyAmount), 0);
    const now = [...priced.values()].reduce((sum, v) => sum + v, 0);
    const drift = net - before - now;
    const lastKey = [...priced.keys()].pop()!;
    priced.set(lastKey, Math.max(priced.get(lastKey)! + drift, 0));
  }

  return new Map([...priced].map(([id, paise]) => [id, fromPaise(paise)]));
}
