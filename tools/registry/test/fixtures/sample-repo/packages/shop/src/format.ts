/**
 * Formats an order number for display.
 *
 * @param orderNumber - Numeric order number.
 * @returns The number with a leading hash.
 */
export function formatOrderNumber(orderNumber: number): string {
  return `#${String(orderNumber)}`;
}
