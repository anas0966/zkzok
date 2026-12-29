// The storefront's outbox against the real test database (docs/tasks/P3-07-page-cache.md,
// ADR-0025): every table a store's pages read has its triggers; a change notes its own store
// only, a redirect visit notes nothing; the app's role cannot read the outbox; a published
// version clears what it covered, and a refused one leaves it.
import { sql } from 'drizzle-orm';
import { describe, expect, it, vi } from 'vitest';
import { createProduct } from '../src/modules/catalog/index.ts';
import {
  createRedirect,
  clearStorefrontChange,
  listStorefrontChanges,
  publishStorefrontVersions,
  startStorefrontCachePublisher,
  saveStorePreferences,
  STOREFRONT_CHANGE_TABLES,
  type StoreCacheVersion,
} from '../src/modules/online-store/index.ts';
import { recordRedirectVisit } from '../src/modules/online-store/redirects.ts';
import { client, createCatalogStore } from './store-harness.ts';

/** Tables with a store that pages never show: no trigger, on purpose. */
const UNWATCHED_TABLES = [
  'background_jobs',
  'inventory_movements',
  'notification_sends',
  'outbox_events',
  'product_imports',
  'store_access',
  'carts',
  'cart_lines',
  'orders',
  'order_lines',
  'order_allocations',
  'order_confirmation_codes',
  'order_events',
  'order_fulfillments',
  'order_fulfillment_lines',
  'order_returns',
  'order_return_lines',
  'order_refunds',
  'order_refund_lines',
  'customers',
  'customer_addresses',
  'customer_notes',
  'customer_sign_in_codes',
  'customer_sessions',
  'store_message_settings',
  'member_alert_preferences',
  'message_deliveries',
  'cart_checkouts',
  'cart_reminder_opt_outs',
  'store_cart_recovery',
  // The apps a store installed (P5-02): their payment methods show at checkout, which is never cached.
  'store_apps',
  // The business verification (P5-03): read at checkout for the order limit, never cached.
  'store_verifications',
  'verification_owners',
  'verification_documents',
  // Card payments (P5-05): the checkout's, never cached.
  'payment_attempts',
  'payment_events',
  'payment_refunds',
  'app_connections',
  'store_order_counters',
  'store_checkout_settings',
  'store_payment_settings',
  'store_tax_regions',
  'store_tax_settings',
  'shipping_profiles',
  'shipping_rates',
  'shipping_packages',
  'shipping_events',
  'shipping_zones',
  'store_redirect_hits',
  // Billing (P5-12): never on a page; a store closed for its subscription changes `stores`.
  'store_subscriptions',
  'billing_invoices',
  'store_sender_domains',
  'store_role_assignments',
  'storefront_changes',
  // The search index's own outbox (P5-11), and the synonyms it reads: the indexer notes the
  // store's change once the index has them (0097).
  'search_changes',
  'store_search_synonyms',
  'team_invitation_stores',
  'theme_drafts',
  // The store's own WhatsApp templates (P5-10).
  'whatsapp_templates',
];

/**
 * Reads a store's last outbox row, or zero. The outbox lists the 500 oldest stores; while the
 * whole suite runs, other files' stores can fill them, so those are cleared until this one
 * shows or the outbox has room (no other test reads the outbox).
 *
 * @param storeId - The store.
 * @returns The row's number.
 */
async function readLastChange(storeId: string): Promise<number> {
  for (;;) {
    const changes = await listStorefrontChanges(client);
    const own = changes.find((change) => change.storeId === storeId);
    if (own || changes.length < 500) return own?.lastChange ?? 0;
    for (const change of changes) await clearStorefrontChange(client, change);
  }
}

describe('the storefront outbox', () => {
  it('watches every table with a store, except the ones pages never show', async () => {
    const rows = await client.db.execute<{ table_name: string; triggers: number }>(sql`
      select c.table_name,
             (select count(*) from pg_trigger t
               where t.tgrelid = ('public.' || c.table_name)::regclass
                 and t.tgname like '%_storefront_%')::int as triggers
      from information_schema.columns c
      where c.table_schema = 'public' and c.column_name = 'store_id'
      union
      select 'stores', (select count(*) from pg_trigger t
        where t.tgrelid = 'public.stores'::regclass and t.tgname like '%_storefront_%')::int
      order by 1`);
    const watched = rows.filter((row) => !UNWATCHED_TABLES.includes(row.table_name));
    expect(watched.map((row) => row.table_name).sort()).toEqual(
      [...STOREFRONT_CHANGE_TABLES].sort(),
    );
    for (const row of watched) expect(row.triggers, row.table_name).toBe(3);
  });

  it('notes a change for its own store only, and none for a redirect visit', async () => {
    const { owner, storeId } = await createCatalogStore();
    const other = await createCatalogStore();
    const otherBefore = await readLastChange(other.storeId);
    const start = await readLastChange(storeId);
    await createProduct(client, owner, storeId, {
      title: 'Linen shirt',
      variants: [{ priceMinor: 1000 }],
    });
    const afterProduct = await readLastChange(storeId);
    expect(afterProduct).toBeGreaterThan(start);
    await saveStorePreferences(client, owner, storeId, { autoRedirect: false });
    const redirect = await createRedirect(client, owner, storeId, { from: '/old', to: '/new' });
    const afterRedirect = await readLastChange(storeId);
    expect(afterRedirect).toBeGreaterThan(afterProduct);
    await recordRedirectVisit(client, storeId, redirect.id);
    expect(await readLastChange(storeId)).toBe(afterRedirect);
    expect(await readLastChange(other.storeId)).toBe(otherBefore);
    // The app's role sees no row of the outbox itself.
    const visible = await client.db.execute(sql`select count(*)::int as n from storefront_changes`);
    expect(visible[0]).toEqual({ n: 0 });
  });

  it('clears what a published version covered, and keeps it when the Worker refuses', async () => {
    const { owner, storeId } = await createCatalogStore();
    await createProduct(client, owner, storeId, {
      title: 'Cotton dress',
      variants: [{ priceMinor: 1500 }],
    });
    const refused = await publishStorefrontVersions(client, {
      origin: 'http://storefront.test',
      token: 'secret',
      buildFreeHost: (subdomain) => `${subdomain}.shops.test`,
      fetcher: () => Promise.resolve(new Response(null, { status: 503 })),
    }).catch((error: unknown) => error);
    expect(refused).toBeInstanceOf(Error);
    expect(await readLastChange(storeId)).toBeGreaterThan(0);

    const sent: { url: string; auth: string | null; stores: StoreCacheVersion[] }[] = [];
    await publishStorefrontVersions(client, {
      origin: 'http://storefront.test',
      token: 'secret',
      buildFreeHost: (subdomain) => `${subdomain}.shops.test`,
      fetcher: (input, init) => {
        sent.push({
          url: input instanceof Request ? input.url : input.toString(),
          auth: new Headers(init?.headers).get('authorization'),
          ...(JSON.parse(init?.body as string) as { stores: StoreCacheVersion[] }),
        });
        return Promise.resolve(new Response(null, { status: 204 }));
      },
    });
    expect(sent[0]?.url).toBe('http://storefront.test/_platform/store-updates');
    expect(sent[0]?.auth).toBe('Bearer secret');
    const mine = sent[0]?.stores.find((entry) => entry.storeId === storeId);
    expect(mine?.version).toMatch(/^[0-9a-f]{16}$/u);
    // The store itself changed when it was set up: its hosts go along, all to its free address.
    expect(mine?.hosts).toEqual({
      primaryHost: expect.stringMatching(/\.shops\.test$/u) as unknown,
      defaultLocale: 'ar',
      hosts: [expect.stringMatching(/\.shops\.test$/u) as unknown],
    });
    expect(await readLastChange(storeId)).toBe(0);
  });

  it('publishes on the trigger’s notification, without waiting for the next sweep', async () => {
    const versions = new Map<string, string>();
    const publisher = await startStorefrontCachePublisher(client, {
      origin: 'http://storefront.test',
      token: 'secret',
      buildFreeHost: (subdomain) => `${subdomain}.shops.test`,
      fetcher: (_input, init) => {
        const body = JSON.parse(init?.body as string) as { stores: StoreCacheVersion[] };
        for (const entry of body.stores) versions.set(entry.storeId, entry.version);
        return Promise.resolve(new Response(null, { status: 204 }));
      },
    });
    try {
      const { owner, storeId } = await createCatalogStore();
      await vi.waitFor(() => {
        expect(versions.has(storeId)).toBe(true);
      });
      const first = versions.get(storeId);
      await saveStorePreferences(client, owner, storeId, { autoRedirect: false });
      await vi.waitFor(() => {
        expect(versions.get(storeId)).not.toBe(first);
      });
    } finally {
      await publisher.stop();
    }
  });
});
