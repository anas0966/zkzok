/**
 * Sample data shown in the gallery: names, codes and amounts are data, not UI text, so they
 * live here instead of the translation files.
 * @module ui-gallery
 */

/** Customers in the sample orders table, with their order total in US dollars. */
export const SAMPLE_ORDERS = [
  { customer: 'Ahmad Saleh', total: 49, status: 'paid' },
  { customer: 'Sara Khoury', total: 120, status: 'pending' },
] as const;

/** Currencies offered in the sample select. */
export const SAMPLE_CURRENCIES = ['SYP', 'SAR', 'IQD', 'USD'] as const;

/** Sample order number, shown inside translated sentences. */
export const SAMPLE_ORDER_NUMBER = '#1042';

/** Placeholder of the sample email field and value of the sample phone field. */
export const SAMPLE_EMAIL = 'name@example.com';
export const SAMPLE_PHONE = '0912';

/** Initials of the sample avatar and the shortcut of the sample menu item. */
export const SAMPLE_INITIALS = 'AS';
export const SAMPLE_SHORTCUT = '⌘D';
