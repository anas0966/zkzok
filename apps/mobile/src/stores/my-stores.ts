/**
 * The person's stores for the switcher (screen 214, P6-02), and how each one stands.
 * @module mobile
 */
import { hasAccess, type PermissionArea } from '@zkzok/core/permissions/catalog';
import { parseGraphql, type ResultOf } from '@zkzok/graphql';

/** The stores the signed-in person works in. */
export const MY_STORES = parseGraphql(`
  query MobileStores {
    myStores {
      id name storefrontUrl country archivedAt trialEndsAt lockReason defaultCurrency
      permissions { area level export }
    }
  }
`);

/** One store as the switcher shows it. */
export type SwitcherStore = ResultOf<typeof MY_STORES>['myStores'][number];

/** How a store stands: selling, in its trial with the days left, or locked. */
export type StoreStanding =
  | { readonly kind: 'live' }
  | { readonly kind: 'trial'; readonly daysLeft: number }
  | { readonly kind: 'locked' };

/** A day in milliseconds. */
const DAY_MS = 86_400_000;

/**
 * Keeps the stores the switcher offers: every store but the archived ones, in the server's
 * order.
 *
 * @param stores - The person's stores.
 * @returns The open stores.
 */
export function listOpenStores(stores: readonly SwitcherStore[]): readonly SwitcherStore[] {
  return stores.filter((store) => store.archivedAt === null);
}

/**
 * Tells how a store stands: locked (subscription or trial ended), in its trial with whole
 * days left (a part day counts as one), or selling.
 *
 * @param store - The store.
 * @param now - The current time.
 * @returns Its standing.
 */
export function describeStoreStanding(store: SwitcherStore, now: Date): StoreStanding {
  if (store.lockReason !== null) return { kind: 'locked' };
  const trialEnd = store.trialEndsAt === null ? Number.NaN : Date.parse(store.trialEndsAt);
  if (trialEnd > now.getTime()) {
    return { kind: 'trial', daysLeft: Math.ceil((trialEnd - now.getTime()) / DAY_MS) };
  }
  return { kind: 'live' };
}

/**
 * Gives the store's address as the switcher writes it, without the scheme.
 *
 * @param store - The store.
 * @returns E.g. `urbanthreads.com`.
 */
export function formatStoreAddress(store: SwitcherStore): string {
  return store.storefrontUrl.replace(/^https?:\/\//u, '').replace(/\/$/u, '');
}

/**
 * Tells whether the person reaches an area of a store at a level, by their role there (the
 * server refuses the same; the screens leave out what it would refuse).
 *
 * @param store - The store, with the person's grants in it.
 * @param area - The area, e.g. `orders`.
 * @param level - `view` to see it, `edit` to change it.
 * @returns True when the role reaches that level.
 * @see hasAccess - the rule, shared with the server.
 */
export function canReachStoreArea(
  store: SwitcherStore,
  area: PermissionArea,
  level: 'view' | 'edit' = 'view',
): boolean {
  return hasAccess(
    store.permissions.find((grant) => grant.area === area),
    level,
  );
}
