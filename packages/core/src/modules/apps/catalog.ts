/**
 * The App Store's catalog (P5-02, screens 24 and 25): the apps the platform's team builds on
 * the public app interfaces (architecture: payments and shipping as apps), what each asks of
 * a store, and its plans. Pure data and comparisons; the texts are the admin's.
 * @module apps
 */
import { hasAccess, type AccessLevel, type PermissionArea } from '../permissions/index.ts';

/** The App Store's categories with apps (screen 24's chips). */
export const APP_CATEGORIES = ['payments', 'shipping', 'messaging'] as const;
export type AppCategory = (typeof APP_CATEGORIES)[number];

/** A store's connection to an app: working, or refused at its last check (ADR-0032). */
export const APP_CONNECTION_STATUSES = ['connected', 'error'] as const;
export type AppConnectionStatus = (typeof APP_CONNECTION_STATUSES)[number];

/** One thing an app asks of a store: an area of its data, read or changed (screen 25's rows). */
export interface AppAccess {
  readonly area: PermissionArea;
  readonly level: Exclude<AccessLevel, 'none'>;
}

/** A plan of an app, priced in USD a month on the store's bill (P5-12). */
export interface AppPlan {
  readonly id: string;
  readonly monthlyPriceUsd: number;
}

/** An app in the App Store. */
export interface AppListing {
  readonly id: string;
  /** The brand, written the same in every language. */
  readonly name: string;
  readonly category: AppCategory;
  /** What it asks of the store, shown before installing. */
  readonly access: readonly AppAccess[];
  readonly plans: readonly AppPlan[];
}

/** Free: the platform's own apps add nothing to the bill; each provider charges its own fees. */
const FREE_PLAN: readonly AppPlan[] = [{ id: 'free', monthlyPriceUsd: 0 }];

/** A payment app reads the order and its customer, records the payment and refunds it. */
const PAYMENT_ACCESS: readonly AppAccess[] = [
  { area: 'orders', level: 'edit' },
  { area: 'refunds', level: 'edit' },
  { area: 'customers', level: 'view' },
];

/** A shipping app fulfils orders to their customers, from the store's locations. */
const SHIPPING_ACCESS: readonly AppAccess[] = [
  { area: 'orders', level: 'edit' },
  { area: 'customers', level: 'view' },
  { area: 'warehouses', level: 'view' },
];

/** A messaging app sends the store's order messages to its customers (P5-10). */
const MESSAGING_ACCESS: readonly AppAccess[] = [
  { area: 'orders', level: 'view' },
  { area: 'customers', level: 'view' },
];

/** The apps, in the App Store's order. */
export const APP_CATALOG: readonly AppListing[] = [
  { id: 'stripe', name: 'Stripe', category: 'payments', access: PAYMENT_ACCESS, plans: FREE_PLAN },
  { id: 'paypal', name: 'PayPal', category: 'payments', access: PAYMENT_ACCESS, plans: FREE_PLAN },
  { id: 'tap', name: 'Tap', category: 'payments', access: PAYMENT_ACCESS, plans: FREE_PLAN },
  { id: 'aramex', name: 'Aramex', category: 'shipping', access: SHIPPING_ACCESS, plans: FREE_PLAN },
  { id: 'smsa', name: 'SMSA', category: 'shipping', access: SHIPPING_ACCESS, plans: FREE_PLAN },
  { id: 'dhl', name: 'DHL', category: 'shipping', access: SHIPPING_ACCESS, plans: FREE_PLAN },
  {
    id: 'whatsapp',
    name: 'WhatsApp Business',
    category: 'messaging',
    access: MESSAGING_ACCESS,
    plans: FREE_PLAN,
  },
];

/**
 * Finds an app in the catalog.
 *
 * @param appId - The app's id.
 * @returns The listing, or `undefined` for an unknown id.
 */
export function findAppListing(appId: string): AppListing | undefined {
  return APP_CATALOG.find((app) => app.id === appId);
}

/**
 * Lists what an app asks for that the store has not approved: an area it has no grant on,
 * or a change where only reading was approved (screen 108's "Updated permissions").
 *
 * @param asked - What the app asks for now.
 * @param granted - What the owner approved.
 * @returns The requests not covered, in the app's order.
 * @see hasAccess - the same comparison as members' grants.
 */
export function listMissingAppAccess(
  asked: readonly AppAccess[],
  granted: readonly AppAccess[],
): AppAccess[] {
  return asked.filter((request) => {
    const grant = granted.find((item) => item.area === request.area);
    return !hasAccess(grant ? { level: grant.level, export: false } : undefined, request.level);
  });
}
