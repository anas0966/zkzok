/**
 * Orders' amounts with no server dependency (P4-07c), shared with the admin: what a refund pays
 * back is figured the same on screen 58 and on the server.
 * @module orders
 */

/** An order's amounts a refund is figured from. */
export interface RefundableOrder {
  readonly subtotal: number;
  readonly shipping: number;
  readonly tax: number;
  readonly taxIncluded: boolean;
}

/**
 * Figures what a refund pays back: each line's units at the price paid, their share of a tax
 * added on top (none when prices include it), and the shipping when chosen. The cash-on-delivery
 * fee is never paid back.
 *
 * @param order - The order's amounts.
 * @param lines - Each refunded line's units, of how many, at what total.
 * @param shipping - The shipping to pay back (0 for none).
 * @returns The amount and the shipping within it, in minor units.
 */
export function calculateRefundAmount(
  order: RefundableOrder,
  lines: readonly {
    readonly quantity: number;
    readonly ofQuantity: number;
    readonly lineTotal: number;
  }[],
  shipping: number,
): { amount: number; shipping: number } {
  const items = lines.reduce(
    (sum, line) => sum + Math.round((line.lineTotal * line.quantity) / line.ofQuantity),
    0,
  );
  const tax =
    order.taxIncluded || order.subtotal === 0
      ? 0
      : Math.min(order.tax, Math.round((order.tax * items) / order.subtotal));
  return { amount: items + tax + shipping, shipping };
}

/** Units of an order line in a return or a refund. */
export interface OrderPartLine {
  readonly orderLineId: string;
  readonly quantity: number;
}

/**
 * Adds up a line's units over parts (shipments, returns, refunds) that count.
 *
 * @param parts - The parts, each with its lines.
 * @param orderLineId - The line.
 * @param counts - Which parts count (all by default).
 * @returns The units.
 */
export function sumOrderLineUnits<Part extends { readonly lines: readonly OrderPartLine[] }>(
  parts: readonly Part[],
  orderLineId: string,
  counts: (part: Part) => boolean = () => true,
): number {
  return parts
    .filter(counts)
    .flatMap((part) => part.lines)
    .filter((line) => line.orderLineId === orderLineId)
    .reduce((sum, line) => sum + line.quantity, 0);
}
