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

/**
 * Builds a formatter that prefixes values.
 *
 * @param prefix - Text to put first.
 * @returns The formatter.
 */
function buildPrefixer(prefix: string): (value: string) => string {
  return (value) => `${prefix}-${value}`;
}

/** Formats a SKU with the store prefix; a value produced by a factory, not a function literal. */
export const formatSku = buildPrefixer('SKU');
