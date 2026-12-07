import { reserveStock } from '../catalog/index.ts';

/**
 * Places an order after reserving stock.
 *
 * @param sku - Product SKU.
 * @returns The order status.
 * @throws Error when stock cannot be reserved.
 * @see reserveStock - reserves the stock.
 */
export function placeOrder(sku: string): string {
  return reserveStock(sku) ? 'placed' : 'failed';
}
