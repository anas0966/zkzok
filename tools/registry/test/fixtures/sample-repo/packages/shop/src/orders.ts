import { formatOrderNumber } from './format.ts';

/**
 * Creates an order and returns its display number.
 *
 * @param id - Order id.
 * @returns The display number.
 * @see formatOrderNumber - formats the number.
 * @see sendReceipt - not a real function.
 */
export function createOrder(id: number): string {
  return formatOrderNumber(id);
}

/**
 * Gets an order by id.
 *
 * @param id - Order id.
 * @returns The id.
 */
export function getOrder(id: number): number {
  return id;
}

/**
 * Fetches an order by id (synonym of getOrder).
 *
 * @param id - Order id.
 * @returns The id.
 */
export const fetchOrder = (id: number): number => id;

export function listOrders(): number[] {
  return [];
}
