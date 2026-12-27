/**
 * The store's payouts page (P5-07, screen 70): for each payment app connected with working
 * keys, its balance, latest payouts and disputes, read live from the provider with the
 * store's own keys. Nothing is kept: a short cache per store and app spares the provider a
 * read on every visit. A provider that offers no such read answers `null` (its dashboard
 * stands in); one that cannot be read is marked unavailable without hiding the others.
 * @module payments
 */
import type {
  PaymentAppMode,
  ProviderBalance,
  ProviderDispute,
  ProviderPayout,
} from '@zkzok/app-sdk/payments';
import { runInTenantContext } from '@zkzok/db';
import type { PaymentAppRegistry, PaymentDependencies } from './catalog.ts';
import { requirePaymentAreaAccess, resolveStorePaymentApp } from './connections.ts';
import { paymentAppConnections } from './schema.ts';

/** One connected payment app on the payouts page. */
export interface PaymentAppPayouts {
  readonly appId: string;
  readonly mode: PaymentAppMode;
  /** The provider's dashboard, for what the platform cannot read. */
  readonly dashboardUrl: string;
  /** `null` when the provider offers no balance read. */
  readonly balance: ProviderBalance | null;
  /** `null` when the provider offers no payout read. */
  readonly payouts: readonly ProviderPayout[] | null;
  /** `null` when the provider offers no dispute read. */
  readonly disputes: readonly ProviderDispute[] | null;
  /** The provider could not be read now (down, or the keys no longer work). */
  readonly unavailable: boolean;
}

/** How long a store's reads are reused before the provider is asked again. */
export const PAYOUTS_CACHE_MS = 60_000;

/** The reads recently made, per connectors (so each deployment and test has its own). */
const recentReads = new WeakMap<
  PaymentAppRegistry,
  Map<string, { readonly until: number; readonly value: PaymentAppPayouts }>
>();

/**
 * Reads a settled read's value: its result, `null` when the provider has no such read, and
 * marks the app unavailable when it failed.
 *
 * @param result - The settled read, or `null` for a read the provider lacks.
 * @param failed - Called when the read failed.
 * @returns The value, or `null`.
 */
function readSettledValue<T>(result: PromiseSettledResult<T> | null, failed: () => void): T | null {
  if (!result) return null;
  if (result.status === 'fulfilled') return result.value;
  failed();
  return null;
}

/**
 * Reads a store's payouts page: every connected payment app's balance, payouts and disputes,
 * from its provider, in parallel; reused for a minute per store and app (reconnecting with
 * other keys reads afresh).
 *
 * @param deps - The database, connectors and cipher.
 * @param userId - The member.
 * @param storeId - The store.
 * @param now - The moment of reading (tests set it).
 * @returns Each connected app's reads, in the order they were connected.
 * @throws PaymentError `NOT_FOUND`, `FORBIDDEN` (payouts: view).
 * @see resolveStorePaymentApp - the provider of each app.
 */
export async function readStorePayoutsOverview(
  deps: PaymentDependencies,
  userId: string,
  storeId: string,
  now: Date = new Date(),
): Promise<PaymentAppPayouts[]> {
  const context = await requirePaymentAreaAccess(deps.database, userId, storeId, 'payouts', 'view');
  const apps = await runInTenantContext(deps.database, context, async (tx) => {
    const rows = await tx
      .select()
      .from(paymentAppConnections)
      .orderBy(paymentAppConnections.createdAt);
    return Promise.all(
      rows.map(async (row) => ({
        row,
        app:
          row.status === 'connected'
            ? await resolveStorePaymentApp(deps, tx, storeId, row.appId)
            : null,
      })),
    );
  });
  let cache = recentReads.get(deps.apps);
  if (!cache) {
    cache = new Map();
    recentReads.set(deps.apps, cache);
  }
  const reads = cache;
  return Promise.all(
    apps.map(async ({ row, app }) => {
      const connector = deps.apps(row.appId);
      const dashboardUrl = connector?.readDashboardUrl(row.mode) ?? '';
      const key = `${storeId}:${row.appId}:${String(row.updatedAt.getTime())}`;
      const cached = reads.get(key);
      if (cached && cached.until > now.getTime()) return cached.value;
      const base = { appId: row.appId, mode: row.mode, dashboardUrl };
      if (!app) {
        return { ...base, balance: null, payouts: null, disputes: null, unavailable: true };
      }
      const { provider } = app;
      const [balance, payouts, disputes] = await Promise.all([
        provider.retrieveBalance ? Promise.allSettled([provider.retrieveBalance()]) : null,
        provider.listPayouts ? Promise.allSettled([provider.listPayouts()]) : null,
        provider.listDisputes ? Promise.allSettled([provider.listDisputes()]) : null,
      ]);
      let unavailable = false;
      const markFailed = () => {
        unavailable = true;
      };
      const value: PaymentAppPayouts = {
        ...base,
        balance: readSettledValue(balance?.[0] ?? null, markFailed),
        payouts: readSettledValue(payouts?.[0] ?? null, markFailed),
        disputes: readSettledValue(disputes?.[0] ?? null, markFailed),
        unavailable,
      };
      // A failed read is asked again on the next visit.
      if (!value.unavailable) reads.set(key, { until: now.getTime() + PAYOUTS_CACHE_MS, value });
      return value;
    }),
  );
}
