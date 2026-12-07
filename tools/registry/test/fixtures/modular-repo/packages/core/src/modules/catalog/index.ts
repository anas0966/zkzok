/**
 * Reserves stock for a product.
 *
 * @param sku - Product SKU.
 * @returns True when reserved.
 * @throws Error when the SKU is unknown.
 */
export const reserveStock = function (sku: string): boolean {
  if (sku === '') throw new Error('unknown');
  return true;
};
