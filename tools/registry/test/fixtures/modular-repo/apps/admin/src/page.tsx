import { placeOrder } from '../../../packages/core/src/modules/orders/service.ts';

/**
 * Renders the checkout button label.
 *
 * @returns The label.
 */
export function renderCheckoutLabel(): string {
  return placeOrder('SKU-1');
}
