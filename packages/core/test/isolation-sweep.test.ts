// Isolation sweep over every tenant table (docs/tasks/P1-10-security.md): account A is seeded
// through the real services, then account B's full context must neither read, change nor
// delete any of A's rows. A new tenant table that the seed does not reach fails the sweep.
import { addStoreDomain, setPrimaryStoreDomain } from '../src/modules/domains/index.ts';
import { STOREFRONT_TEST_CONTEXT } from './store-harness.ts';
import { randomUUID } from 'node:crypto';
import {
  closeDatabaseClient,
  createDatabaseClient,
  readDatabaseConfig,
  runInTenantContext,
  type TenantContext,
} from '@zkzok/db';
import { sql } from 'drizzle-orm';
import { getNamedType, graphql, type ExecutionResult } from 'graphql';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createGraphqlSchema, type GraphqlContext } from '../src/graphql/index.ts';
import { recordAuditEvent } from '../src/modules/audit/index.ts';
import { requestProductImportUpload } from '../src/modules/imports/index.ts';
import { startStoreJob } from '../src/modules/jobs/index.ts';
import { recordRedirectVisit } from '../src/modules/online-store/redirects.ts';
import { createSearchSynonyms } from '../src/modules/search/index.ts';
import {
  billingCharges,
  billingInvoiceLines,
  billingInvoices,
  billingPaymentMethods,
  storeSubscriptions,
} from '../src/modules/billing/index.ts';
import {
  createContentPage,
  createMenu,
  createRedirect,
  saveStorePreferences,
  publishTheme,
  saveThemeDraft,
} from '../src/modules/online-store/index.ts';
import {
  createProduct,
  saveProductTranslation,
  saveVariantMarketPrices,
  setProductMedia,
  createCollection,
} from '../src/modules/catalog/index.ts';
import {
  applyInventoryAdjustment,
  createLocation,
  createTransfer,
  linkStoreLocation,
  saveStoreInventorySettings,
} from '../src/modules/inventory/index.ts';
import { confirmMediaUpload, requestMediaUpload } from '../src/modules/media/index.ts';
import { sendNotification } from '../src/modules/notifications/index.ts';
import { paymentAttempts, paymentEvents, paymentRefunds } from '../src/modules/payments/index.ts';
import { addStoreApp, appConnections } from '../src/modules/apps/index.ts';
import {
  requestVerificationDocumentUpload,
  saveVerificationBusiness,
  saveVerificationOwner,
} from '../src/modules/verification/index.ts';
import {
  saveShippingPackage,
  saveShippingZone,
  shippingEvents,
} from '../src/modules/shipping/index.ts';
import {
  cartCheckouts,
  cartLines,
  cartReminderOptOuts,
  carts,
  storeCartRecovery,
} from '../src/modules/cart/index.ts';
import {
  DISABLED_WHATSAPP_SETUP,
  memberAlertPreferences,
  messageDeliveries,
  storeMessageSettings,
  whatsappTemplates,
} from '../src/modules/notifications/index.ts';
import {
  customerAddresses,
  customerNotes,
  customerSessions,
  customerSignInCodes,
  customers,
} from '../src/modules/customers/index.ts';
import {
  orderAllocations,
  orderConfirmationCodes,
  orderEvents,
  orderFulfillmentLines,
  orderFulfillments,
  orderLines,
  orderRefundLines,
  orderRefunds,
  orderReturnLines,
  orderReturns,
  orders,
  storeOrderCounters,
} from '../src/modules/orders/index.ts';
import {
  saveStoreCheckoutSettings,
  saveStorePaymentSettings,
  saveStoreTaxRegion,
  saveStoreTaxSettings,
} from '../src/modules/checkout/index.ts';
import type { SignedInUser } from '../src/modules/identity/index.ts';
import type { Mailer } from '../src/modules/mail/index.ts';
import { createAccessEvaluator, listAccountRoles } from '../src/modules/permissions/index.ts';
import { createStore, updateStoreMarkets } from '../src/modules/stores/index.ts';
import { acceptInvitation, inviteTeamMember } from '../src/modules/team/index.ts';
import { client, closeIdentityHarness, createPerson, newEmail } from './identity-harness.ts';
import { fakeJobs } from './jobs-harness.ts';
import { createPng, imgproxy, storage, uploadWithForm } from './media-harness.ts';

const config = readDatabaseConfig({
  DATABASE_URL: process.env['TEST_DATABASE_URL'],
  DATABASE_OWNER_URL: process.env['TEST_DATABASE_OWNER_URL'],
});
// Reads the catalog only (FORCE RLS binds the table owner too).
const owner = createDatabaseClient(config.DATABASE_OWNER_URL, { applicationName: 'sweep-owner' });

const sent: string[] = [];
const mailer: Mailer = {
  sendMail: async (email) => {
    sent.push(email.text);
    await Promise.resolve();
  },
  close: () => undefined,
};
const mail = { mailer, appUrl: 'http://localhost:4320' };

afterAll(async () => {
  await closeDatabaseClient(owner);
  await closeIdentityHarness();
});

/** A tenant's full context, every id present. */
interface Tenant extends TenantContext {
  readonly userId: string;
  readonly accountId: string;
  readonly storeId: string;
}

// An account with one store, returned as the owner's full context.
async function createTenant(): Promise<{ person: SignedInUser; context: Tenant }> {
  const person = await createPerson({ name: 'Sweep Person' });
  const store = await createStore(client, person.userId, {
    name: 'Sweep Store',
    subdomain: `sweep-${randomUUID().slice(0, 8)}`,
    industry: 'fashion',
    country: 'JO',
    sellingStage: 'starting',
  });
  return {
    person,
    context: { userId: person.userId, accountId: store.accountId, storeId: store.id },
  };
}

/** A tenant table and the column naming its owner: an account, or a store (P2-02). */
interface TenantTable {
  readonly table: string;
  readonly column: 'id' | 'account_id' | 'store_id';
}

// Lists every table with an `account_id` column (plus `accounts` itself), and every table
// owned by a store (`store_id` without `account_id`).
async function listTenantTables(): Promise<TenantTable[]> {
  const rows = await owner.db.execute<{ table: string; columns: string[] }>(sql`
    select c.table_name as table, array_agg(c.column_name::text) as columns
    from information_schema.columns c
    join information_schema.tables t on t.table_schema = c.table_schema and t.table_name = c.table_name
    where c.table_schema = 'public' and t.table_type = 'BASE TABLE'
      and c.column_name in ('account_id', 'store_id')
    group by c.table_name
    union select 'accounts', array['id'] order by 1`);
  return rows.map(({ table, columns }) => ({
    table,
    column:
      table === 'accounts' ? 'id' : columns.includes('account_id') ? 'account_id' : 'store_id',
  }));
}

// Tables no tenant reads, not even its own rows: the storefront's outbox (P3-07, ADR-0025)
// and the event outbox (P4-02a, ADR-0028), read only by their owner's functions. The leak
// probes still run on them.
const OWNER_ONLY_TABLES: readonly string[] = [
  'storefront_changes',
  'outbox_events',
  // The search index's outbox (P5-11).
  'search_changes',
];

// The id a tenant table's owner column holds for a tenant.
const readOwnerId = (tenant: Tenant, { column }: TenantTable) =>
  column === 'store_id' ? tenant.storeId : tenant.accountId;

// Runs a statement in a tenant's context; a refusal (permission denied) counts as zero rows touched.
async function touchAsTenant(context: TenantContext, statement: ReturnType<typeof sql>) {
  try {
    return await runInTenantContext(client, context, async (tx) => {
      const rows = await tx.execute(statement);
      return rows.length;
    });
  } catch (error) {
    const code = (error as { cause?: { code?: string } }).cause?.code;
    if (code === '42501') return 0;
    throw error;
  }
}

let a: Tenant;
let b: Tenant;
// Account A's ids that an outsider will aim at, and B's own role (for mixed inputs).
const target = {
  roleId: '',
  invitationId: '',
  memberId: '',
  otherRoleId: '',
  productId: '',
  mediaId: '',
  collectionId: '',
  jobId: '',
  importId: '',
  locationId: '',
  otherLocationId: '',
  variantId: '',
  transferId: '',
  pageId: '',
  menuId: '',
  verificationOwnerId: '',
  redirectId: '',
  synonymGroupId: '',
  domainId: '',
  shippingZoneId: '',
  shippingPackageId: '',
  taxRegionId: '',
  orderId: '',
  fulfillmentId: '',
  returnId: '',
  refundId: '',
  customerId: '',
  customerAddressId: '',
  cartCheckoutId: '',
};

beforeAll(async () => {
  const tenantA = await createTenant();
  const tenantB = await createTenant();
  a = tenantA.context;
  b = tenantB.context;
  const { accountId } = a;
  const { storeId } = a;
  const { roles } = await listAccountRoles(client, tenantA.person.userId, accountId);
  const roleId = roles[0]?.id ?? '';
  target.roleId = roleId;
  const rolesB = await listAccountRoles(client, tenantB.person.userId, b.accountId);
  target.otherRoleId = rolesB.roles[0]?.id ?? '';
  const invite = { name: null, twoFactorRequired: false, expiresInDays: 7 };
  const stores = [{ storeId, roleId }];
  // One accepted invitation (member + store role) and one pending (invitation rows).
  const member = await createPerson({ name: 'Sweep Person' });
  await inviteTeamMember(client, mail, tenantA.person, accountId, {
    ...invite,
    email: member.email,
    stores,
  });
  const token = /\/invite\/([\w-]+)/.exec(sent.at(-1) ?? '')?.[1] ?? '';
  await acceptInvitation(client, member, token);
  target.memberId = member.userId;
  const pending = await inviteTeamMember(client, mail, tenantA.person, accountId, {
    ...invite,
    email: newEmail(),
    stores,
  });
  target.invitationId = pending.id;
  // A product with every catalog row: option, variant, translation and market price (P2-02).
  await updateStoreMarkets(client, tenantA.person.userId, storeId, {
    languages: ['ar', 'en'],
    defaultLanguage: 'ar',
    currencies: ['JOD'],
    defaultCurrency: 'JOD',
    primaryMarket: 'JO',
    otherMarkets: [],
  });
  const product = await createProduct(client, tenantA.person.userId, storeId, {
    title: 'Sweep Shirt',
    options: [{ name: 'Size', values: ['M'] }],
    variants: [{ optionValues: ['M'], sku: 'SWEEP-M', priceMinor: 1000 }],
  });
  await saveProductTranslation(client, tenantA.person.userId, storeId, product.product.id, {
    locale: 'en',
    title: 'Sweep Shirt',
  });
  await saveVariantMarketPrices(client, tenantA.person.userId, storeId, product.product.id, [
    { variantId: product.variants[0]?.id ?? '', market: 'JO', priceMinor: 900 },
  ]);
  // An image on that product (P2-03): media_assets and product_media.
  const png = createPng(8, 8);
  const upload = await requestMediaUpload(client, storage, tenantA.person.userId, storeId, {
    fileName: 'sweep.png',
    contentType: 'image/png',
    byteSize: png.length,
  });
  await uploadWithForm(upload.form, new Uint8Array(png), 'image/png');
  await confirmMediaUpload(client, storage, tenantA.person.userId, storeId, upload.media.id);
  target.productId = product.product.id;
  target.mediaId = upload.media.id;
  await setProductMedia(client, tenantA.person.userId, storeId, product.product.id, [
    { mediaId: upload.media.id },
  ]);
  // A manual collection holding that product (P2-06): collections and collection_products.
  const collection = await createCollection(client, tenantA.person.userId, storeId, {
    title: 'Sweep picks',
    kind: 'manual',
    productIds: [product.product.id],
  });
  target.collectionId = collection.collection.id;
  // Stock (P2-07): two linked locations, a level, its history, a draft transfer, settings.
  const warehouse = await createLocation(client, tenantA.person.userId, accountId, {
    name: 'Sweep warehouse',
    kind: 'warehouse',
    country: 'JO',
  });
  const thirdParty = await createLocation(client, tenantA.person.userId, accountId, {
    name: 'Sweep 3PL',
    kind: 'third_party',
    country: 'AE',
  });
  for (const location of [warehouse, thirdParty]) {
    await linkStoreLocation(client, tenantA.person.userId, storeId, location.location.id);
  }
  const variantId = product.variants[0]?.id ?? '';
  await applyInventoryAdjustment(client, tenantA.person.userId, storeId, {
    locationId: warehouse.location.id,
    variantId,
    delta: 5,
    reason: 'received',
  });
  const transfer = await createTransfer(
    client,
    tenantA.person.userId,
    accountId,
    {
      fromLocationId: warehouse.location.id,
      toLocationId: thirdParty.location.id,
      fromStoreId: storeId,
      toStoreId: storeId,
      reason: 'restock',
      lines: [{ variantId, quantity: 1 }],
    },
    false,
  );
  await saveStoreInventorySettings(client, tenantA.person.userId, storeId, {
    fulfilmentRule: 'priority',
    protectOtherStores: true,
  });
  target.locationId = warehouse.location.id;
  target.otherLocationId = thirdParty.location.id;
  target.variantId = variantId;
  target.transferId = transfer.transfer.id;
  // Published theme settings with an image (P3-04b): theme_drafts, theme_versions and
  // theme_version_media.
  await saveThemeDraft(client, tenantA.person.userId, storeId, {
    story: { imageId: upload.media.id },
  });
  await publishTheme(client, tenantA.person.userId, storeId);
  // A content page (P3-06b): store_pages.
  const page = await createContentPage(client, tenantA.person.userId, storeId, {
    title: { ar: 'من نحن' },
  });
  target.pageId = page.id;
  // A menu (P3-06c): store_menus.
  const menu = await createMenu(client, tenantA.person.userId, storeId, {
    title: { ar: 'القائمة' },
    placement: 'header',
    items: [{ title: { ar: 'من نحن' }, link: { type: 'page', id: page.id } }],
  });
  target.menuId = menu.id;
  // An app (P5-02): store_apps.
  await addStoreApp(client, tenantA.person.userId, storeId, 'dhl', 'free');
  // The business verification (P5-03): store_verifications, verification_owners and
  // verification_documents (an upload signed, not sent).
  await saveVerificationBusiness(client, tenantA.person.userId, storeId, {
    businessType: 'company',
    country: 'JO',
    legalName: 'A Trading LLC',
    registrationNumber: '200145873',
    industry: 'Fashion',
    monthlySales: 'under5k',
    registeredAddress: 'Rainbow St 12, Amman',
    incorporatedOn: '2023-03-14',
  });
  const verificationOwner = await saveVerificationOwner(
    client,
    tenantA.person.userId,
    storeId,
    null,
    { fullName: 'Ahmad Odeh', role: 'director', ownershipPercent: 100, nationality: 'JO' },
  );
  target.verificationOwnerId = verificationOwner.id;
  await requestVerificationDocumentUpload(client, storage, tenantA.person.userId, storeId, {
    kind: 'commercialRegistration',
    fileName: 'cr.pdf',
    byteSize: 1000,
  });
  // A card payment's attempt, a handled provider event and a refund sent (P5-05):
  // payment_attempts, payment_events and payment_refunds, as the payments module writes them.
  await runInTenantContext(client, { storeId }, async (tx) => {
    const [attempt] = await tx
      .insert(paymentAttempts)
      .values({
        storeId,
        orderId: crypto.randomUUID(),
        attempt: 1,
        appId: 'stripe',
        idempotencyKey: `sweep:${crypto.randomUUID()}`,
        providerRef: `pay_${crypto.randomUUID()}`,
        amount: 1000,
        currency: 'JOD',
        status: 'succeeded',
      })
      .returning();
    await tx
      .insert(paymentEvents)
      .values({ storeId, appId: 'stripe', eventId: `evt_${crypto.randomUUID()}`, type: 'x' });
    // A carrier's event handled once (P5-08): shipping_events.
    await tx
      .insert(shippingEvents)
      .values({ storeId, appId: 'aramex', eventId: `evt_${crypto.randomUUID()}`, type: 'x' });
    await tx.insert(paymentRefunds).values({
      storeId,
      attemptId: attempt?.id ?? '',
      idempotencyKey: `sweep:${crypto.randomUUID()}`,
      amount: 100,
    });
    // A store's sealed keys for its payment app (P5-06, ADR-0032): app_connections.
    await tx.insert(appConnections).values({
      storeId,
      appId: 'stripe',
      mode: 'test',
      credentials: 'v1.sealed',
      secretHint: 'ab12',
      connectedBy: tenantA.person.userId,
    });
  });
  // A store's subscription with a card, an invoice, its line and a charge (P5-12):
  // store_subscriptions, billing_payment_methods, billing_invoices, billing_invoice_lines and
  // billing_charges, all the account's.
  await runInTenantContext(client, { accountId }, async (tx) => {
    const [card] = await tx
      .insert(billingPaymentMethods)
      .values({
        accountId,
        gateway: 'simulator',
        customerRef: 'cus_sweep',
        methodRef: `pm_sweep_${randomUUID()}`,
        brand: 'visa',
        last4: '4242',
        expMonth: 12,
        expYear: 2030,
        isDefault: true,
      })
      .returning({ id: billingPaymentMethods.id });
    await tx.insert(storeSubscriptions).values({
      storeId,
      accountId,
      planId: 'pro',
      period: 'monthly',
      status: 'active',
      priceCents: 7900,
      priceLockedUntil: new Date('2030-01-01T00:00:00Z'),
      paymentMethodId: card?.id ?? null,
    });
    const [invoice] = await tx
      .insert(billingInvoices)
      .values({
        number: `INV-SWEEP-${randomUUID().slice(0, 8)}`,
        accountId,
        storeId,
        status: 'paid',
        totalCents: 7900,
        periodStart: new Date('2026-12-01T00:00:00Z'),
        periodEnd: new Date('2027-01-01T00:00:00Z'),
      })
      .returning({ id: billingInvoices.id });
    const invoiceId = invoice?.id ?? '';
    await tx
      .insert(billingInvoiceLines)
      .values({ invoiceId, accountId, kind: 'plan', amountCents: 7900 });
    await tx.insert(billingCharges).values({
      invoiceId,
      accountId,
      attempt: 1,
      idempotencyKey: `invoice:${invoiceId}:1`,
      gateway: 'simulator',
      status: 'succeeded',
      amountCents: 7900,
    });
  });
  // A redirect with a visit, preferences and a password (P3-06d): store_redirects,
  // store_redirect_hits, store_preferences and store_access.
  const redirect = await createRedirect(client, tenantA.person.userId, storeId, {
    from: '/old',
    to: '/',
  });
  target.redirectId = redirect.id;
  // A synonym group (P5-11): store_search_synonyms.
  const synonyms = await createSearchSynonyms(client, tenantA.person.userId, storeId, [
    'جاكيت',
    'jacket',
  ]);
  target.synonymGroupId = synonyms.id;
  await recordRedirectVisit(client, storeId, redirect.id);
  // A notification sent (P4-02b): notification_sends, through a channel that delivers nowhere.
  await sendNotification(
    {
      client,
      channels: [{ name: 'sms', send: () => Promise.resolve({ providerMessageId: 'sweep' }) }],
    },
    {
      storeId,
      purpose: 'codConfirmation',
      recipient: { phone: '+962790000001' },
      channels: ['sms'],
      message: { locale: 'ar', text: 'sweep' },
    },
  );
  await saveStorePreferences(client, tenantA.person.userId, storeId, {
    password: 'sweep-password',
    trackers: [{ provider: 'ga4', trackerId: 'G-SWEEP1234', enabled: true }],
  });
  // A domain (P3-08a): store_domains and the platform's domain_hostnames.
  const domain = await addStoreDomain(
    { database: client, ...STOREFRONT_TEST_CONTEXT.domains },
    tenantA.person.userId,
    storeId,
    `sweep-${randomUUID().slice(0, 8)}.example.com`,
  );
  target.domainId = domain.id;
  // Payment and checkout settings (P4-03b): store_payment_settings, store_checkout_settings.
  await saveStorePaymentSettings(
    { database: client, cipher: STOREFRONT_TEST_CONTEXT.cipher },
    tenantA.person.userId,
    storeId,
    { codEnabled: true },
  );
  await saveStoreCheckoutSettings(client, tenantA.person.userId, storeId, { orderNotes: true });
  // A shipping zone with a rate (P4-03c): shipping_profiles, shipping_zones, shipping_rates.
  const zone = await saveShippingZone(client, tenantA.person.userId, storeId, null, {
    name: 'Jordan',
    countries: ['JO'],
    rates: [{ name: 'Standard', price: 3000 }],
  });
  target.shippingZoneId = zone.id;
  // A box the store ships in (P5-08): shipping_packages.
  const box = await saveShippingPackage(client, tenantA.person.userId, storeId, null, {
    name: 'Poly mailer',
    lengthCm: 35,
    widthCm: 45,
    heightCm: 2,
    weightGrams: 50,
  });
  target.shippingPackageId = box.id;
  // A template in the store's own WhatsApp account (P5-10): whatsapp_templates (written
  // directly: submitting needs a connected number at Meta).
  await runInTenantContext(client, { storeId }, (tx) =>
    tx.insert(whatsappTemplates).values({
      storeId,
      name: 'order_confirmed',
      language: 'en',
      category: 'utility',
      status: 'pending',
    }),
  );
  // A shopper's cart with a line (P4-04a): carts, cart_lines (written directly: this store is
  // not public, so the cart's service would refuse it).
  await runInTenantContext(client, { storeId }, async (tx) => {
    const [cart] = await tx
      .insert(carts)
      .values({ storeId, tokenHash: randomUUID(), expiresAt: new Date(Date.now() + 86_400_000) })
      .returning();
    await tx
      .insert(cartLines)
      .values({ cartId: cart?.id ?? '', storeId, variantId: randomUUID(), quantity: 1 });
    // Its started checkout, an opt-out, and the store's cart recovery (P4-10): cart_checkouts,
    // cart_reminder_opt_outs, store_cart_recovery.
    await tx.insert(storeCartRecovery).values({ storeId });
    target.cartCheckoutId = randomUUID();
    await tx.insert(cartCheckouts).values({
      id: target.cartCheckoutId,
      storeId,
      number: 1001,
      cartId: cart?.id ?? null,
      email: 'sweep@example.com',
      currency: 'JOD',
      subtotal: 1_000,
      itemCount: 1,
      recoveryTokenHash: randomUUID(),
    });
    await tx.insert(cartReminderOptOuts).values({ storeId, contactHash: 'sweep' });
  });
  // An order with a line, an allocation and its code, and the store's counter (P4-05a):
  // orders, order_lines, order_allocations, order_confirmation_codes, store_order_counters,
  // and its timeline (P4-06a)
  // (written directly, as the cart).
  await runInTenantContext(client, { storeId }, async (tx) => {
    const [order] = await tx
      .insert(orders)
      .values({
        storeId,
        number: 1001,
        idempotencyKey: randomUUID(),
        status: 'unconfirmed',
        paymentMethod: 'cod',
        currency: 'JOD',
        subtotal: 1000,
        shipping: 0,
        codFee: 0,
        tax: 0,
        taxIncluded: true,
        total: 1000,
        phone: '+962790000000',
        shippingAddress: {
          firstName: 'A',
          lastName: 'B',
          company: null,
          address1: 'Street',
          address2: null,
          city: 'Amman',
          region: 'JO-AM',
          postalCode: null,
          country: 'JO',
          phone: '+962790000000',
        },
        shippingRate: { rateId: randomUUID(), name: 'Standard', minDays: null, maxDays: null },
        locale: 'ar',
        trackingTokenHash: randomUUID(),
      })
      .returning();
    const orderId = order?.id ?? '';
    target.orderId = orderId;
    const [line] = await tx
      .insert(orderLines)
      .values({
        orderId,
        storeId,
        variantId: randomUUID(),
        productTitle: 'Shirt',
        quantity: 1,
        unitPrice: 1000,
        lineTotal: 1000,
        position: 0,
      })
      .returning();
    await tx
      .insert(orderAllocations)
      .values({ orderLineId: line?.id ?? '', storeId, locationId: randomUUID(), quantity: 1 });
    await tx.insert(orderConfirmationCodes).values({
      orderId,
      storeId,
      codeHash: 'hash',
      expiresAt: new Date(Date.now() + 600_000),
    });
    await tx.insert(storeOrderCounters).values({ storeId, lastNumber: 1001 });
    // Its timeline (P4-06a): order_events.
    await tx.insert(orderEvents).values({ orderId, storeId, kind: 'placed', actorType: 'shopper' });
    // A shipment with its line (P4-07a): order_fulfillments, order_fulfillment_lines.
    const [shipment] = await tx
      .insert(orderFulfillments)
      .values({ orderId, storeId, locationId: randomUUID() })
      .returning();
    target.fulfillmentId = shipment?.id ?? '';
    await tx.insert(orderFulfillmentLines).values({
      fulfillmentId: shipment?.id ?? '',
      orderLineId: line?.id ?? '',
      storeId,
      quantity: 1,
    });
    // A return and a refund with their lines (P4-07b): order_returns, order_return_lines,
    // order_refunds, order_refund_lines.
    const [sentBack] = await tx
      .insert(orderReturns)
      .values({ orderId, storeId, number: 1001, reason: 'Sweep' })
      .returning();
    target.returnId = sentBack?.id ?? '';
    await tx.insert(orderReturnLines).values({
      returnId: sentBack?.id ?? '',
      orderLineId: line?.id ?? '',
      storeId,
      quantity: 1,
    });
    const [paidBack] = await tx
      .insert(orderRefunds)
      .values({
        orderId,
        storeId,
        status: 'pending_approval',
        method: 'cash',
        amount: 100,
        reason: 'Sweep',
        requestedBy: tenantA.person.userId,
      })
      .returning();
    target.refundId = paidBack?.id ?? '';
    await tx.insert(orderRefundLines).values({
      refundId: paidBack?.id ?? '',
      orderLineId: line?.id ?? '',
      storeId,
      quantity: 1,
    });
    // A customer with an address and a note (P4-08a): customers, customer_addresses,
    // customer_notes.
    const [buyer] = await tx
      .insert(customers)
      .values({ storeId, firstName: 'Sweep', phone: '+962790001234' })
      .returning();
    target.customerId = buyer?.id ?? '';
    await tx.insert(customerAddresses).values({
      customerId: buyer?.id ?? '',
      storeId,
      address: {
        firstName: 'Sweep',
        lastName: 'Test',
        company: null,
        address1: 'Rainbow St 12',
        address2: null,
        city: 'Amman',
        region: 'JO-AM',
        postalCode: null,
        country: 'JO',
        phone: null,
      },
      isDefault: true,
    });
    target.customerAddressId =
      (await tx.select({ id: customerAddresses.id }).from(customerAddresses).limit(1))[0]?.id ?? '';
    await tx.insert(customerNotes).values({ customerId: buyer?.id ?? '', storeId, body: 'Sweep' });
    // The shopper's sign-in code and session (P4-08c): customer_sign_in_codes, customer_sessions.
    const later = new Date(Date.now() + 600_000);
    await tx
      .insert(customerSignInCodes)
      .values({ storeId, contactHash: 'sweep', codeHash: 'sweep', expiresAt: later });
    // The store's messages (P4-09): store_message_settings, member_alert_preferences,
    // message_deliveries.
    await tx.insert(storeMessageSettings).values({
      storeId,
      message: 'orderConfirmation',
      emailEnabled: true,
      whatsappEnabled: false,
    });
    await tx
      .insert(memberAlertPreferences)
      .values({ storeId, userId: tenantA.person.userId, alert: 'newOrder', enabled: false });
    await tx.insert(messageDeliveries).values({
      storeId,
      eventId: 1,
      message: 'orderConfirmation',
      recipientHash: `sweep-${crypto.randomUUID()}`,
    });
    await tx.insert(customerSessions).values({
      tokenHash: `sweep-${crypto.randomUUID()}`,
      customerId: buyer?.id ?? '',
      storeId,
      expiresAt: later,
    });
  });
  // A tax region and the tax settings (P4-03d): store_tax_regions, store_tax_settings.
  const taxRegion = await saveStoreTaxRegion(client, tenantA.person.userId, storeId, null, {
    country: 'JO',
    taxName: 'GST',
    rateBasisPoints: 1600,
  });
  target.taxRegionId = taxRegion.id;
  await saveStoreTaxSettings(client, tenantA.person.userId, storeId, { pricesIncludeTax: true });
  // A sender email domain (P4-02c): store_sender_domains follows a primary custom domain; a
  // `.localhost` one connects at once with the local DNS and certificate.
  const local = await addStoreDomain(
    { database: client, ...STOREFRONT_TEST_CONTEXT.domains },
    tenantA.person.userId,
    storeId,
    `sweep-${randomUUID().slice(0, 8)}.localhost`,
  );
  await setPrimaryStoreDomain(
    { database: client, ...STOREFRONT_TEST_CONTEXT.domains },
    tenantA.person.userId,
    storeId,
    local.id,
  );
  const job = await startStoreJob(client, fakeJobs, tenantA.person.userId, storeId, {
    kind: 'media_cleanup',
    mediaIds: [randomUUID()],
  });
  target.jobId = job.id;
  const importUpload = await requestProductImportUpload(
    client,
    storage,
    tenantA.person.userId,
    storeId,
    { fileName: 'sweep.csv', byteSize: 10 },
  );
  target.importId = importUpload.productImport.id;
  await recordAuditEvent(
    client,
    { type: 'user', userId: tenantA.person.userId, name: 'Sweep', source: 'web', ipMasked: null },
    { accountId, storeIds: [storeId], action: 'store.archived' },
  );
});

describe('tenant isolation sweep', () => {
  it('seeds a row of account A in every tenant table, visible to A itself', async () => {
    const empty: string[] = [];
    for (const tenantTable of await listTenantTables()) {
      if (OWNER_ONLY_TABLES.includes(tenantTable.table)) continue;
      const column = sql.identifier(tenantTable.column);
      const seen = await touchAsTenant(
        a,
        sql`select 1 from ${sql.identifier(tenantTable.table)} where ${column} = ${readOwnerId(a, tenantTable)}`,
      );
      if (seen === 0) empty.push(tenantTable.table);
    }
    expect(empty).toEqual([]);
  });

  it('lets account B read, change and delete none of A’s rows', async () => {
    const leaks: string[] = [];
    for (const tenantTable of await listTenantTables()) {
      const { table } = tenantTable;
      const target = sql.identifier(table);
      const column = sql.identifier(tenantTable.column);
      const owned = sql`${column} = ${readOwnerId(a, tenantTable)}`;
      const probes = {
        read: sql`select 1 from ${target} where ${owned}`,
        update: sql`update ${target} set ${column} = ${column} where ${owned} returning 1`,
        delete: sql`delete from ${target} where ${owned} returning 1`,
      };
      for (const [name, statement] of Object.entries(probes)) {
        const touched = await touchAsTenant(b, statement);
        if (touched !== 0) leaks.push(`${table}: ${name} ${String(touched)}`);
      }
      const unscoped = await touchAsTenant({}, probes.read);
      if (unscoped !== 0) leaks.push(`${table}: no context read ${String(unscoped)}`);
    }
    expect(leaks).toEqual([]);
  });
});

const schema = createGraphqlSchema();

// A signed-in request context for a tenant's owner.
function createContext(userId: string): GraphqlContext {
  return {
    viewer: { userId, name: 'Sweep Person', email: `${userId}@sweep.test`, locale: 'en' },
    access: createAccessEvaluator(client, userId),
    database: client,
    ...STOREFRONT_TEST_CONTEXT,
    mailer,
    appUrl: 'http://localhost:4320',
    media: { storage, urls: imgproxy },
    jobs: fakeJobs,
    origin: { ip: '203.0.113.9' },
    consumeRateLimit: () => Promise.resolve({ allowed: true }),
    paymentApps: { apps: () => null, webhookBaseUrl: 'https://api.zkzok.test' },
    shippingApps: { carriers: () => null },
    messagingApps: { whatsapp: DISABLED_WHATSAPP_SETUP },
  };
}

// Runs an operation as a tenant's owner.
function runAs(tenant: Tenant, source: string): Promise<ExecutionResult> {
  return graphql({ schema, source, contextValue: createContext(tenant.userId) });
}

const ROLE_INPUT = `{ name: "Sweep", permissions: [{ area: orders, level: edit, export: true }],
  limits: { hideCustomerContact: false } }`;
const PRODUCT_INPUT = `{ title: "Taken", variants: [{ priceMinor: 1 }] }`;
const DETAILS_INPUT = `{ name: "Taken", subdomain: "sweep-${randomUUID().slice(0, 8)}",
  industry: fashion, country: JO, sellingStage: starting }`;

// Every root field that takes an id, aimed at account A. Built lazily: ids exist after seeding.
const OUTSIDER_CALLS: Record<string, () => string> = {
  store: () => `{ store(id: "${a.storeId}") { id } }`,
  accountRoles: () => `{ accountRoles(accountId: "${a.accountId}") { roles { id } } }`,
  activityLog: () => `{ activityLog(accountId: "${a.accountId}", first: 5) { events { id } } }`,
  teamInvitations: () => `{ teamInvitations(accountId: "${a.accountId}") { id } }`,
  teamMembers: () => `{ teamMembers(accountId: "${a.accountId}") { userId } }`,
  archiveStore: () => `mutation { archiveStore(storeId: "${a.storeId}") { id } }`,
  restoreStore: () => `mutation { restoreStore(storeId: "${a.storeId}") { id } }`,
  chooseStorePlan: () =>
    `mutation { chooseStorePlan(storeId: "${a.storeId}", input: { plan: pro, billingInterval: monthly }) { id } }`,
  updateStoreDetails: () =>
    `mutation { updateStoreDetails(storeId: "${a.storeId}", input: ${DETAILS_INPUT}) { id } }`,
  updateStoreMarkets: () =>
    `mutation { updateStoreMarkets(storeId: "${a.storeId}", input: { primaryMarket: JO, otherMarkets: [],
      languages: [ar], defaultLanguage: ar, currencies: [JOD], defaultCurrency: JOD }) { id } }`,
  createStore: () =>
    `mutation { createStore(accountId: "${a.accountId}", input: ${DETAILS_INPUT}) { id } }`,
  createRole: () =>
    `mutation { createRole(accountId: "${a.accountId}", input: ${ROLE_INPUT}) { id } }`,
  updateRole: () =>
    `mutation { updateRole(roleId: "${target.roleId}", input: ${ROLE_INPUT}) { id } }`,
  deleteRole: () => `mutation { deleteRole(roleId: "${target.roleId}") }`,
  inviteTeamMember: () =>
    `mutation { inviteTeamMember(accountId: "${a.accountId}", input: { email: "${newEmail()}",
      expiresInDays: 7, twoFactorRequired: false,
      stores: [{ storeId: "${a.storeId}", roleId: "${target.roleId}" }] }) { id } }`,
  resendInvitation: () =>
    `mutation { resendInvitation(invitationId: "${target.invitationId}") { id } }`,
  revokeInvitation: () => `mutation { revokeInvitation(invitationId: "${target.invitationId}") }`,
  updateTeamMember: () =>
    `mutation { updateTeamMember(accountId: "${a.accountId}", userId: "${target.memberId}",
      stores: [{ storeId: "${a.storeId}", roleId: "${target.roleId}" }]) }`,
  removeTeamMember: () =>
    `mutation { removeTeamMember(accountId: "${a.accountId}", userId: "${target.memberId}") }`,
  products: () => `{ products(storeId: "${a.storeId}") { total } }`,
  product: () => `{ product(storeId: "${a.storeId}", id: "${target.productId}") { id } }`,
  catalogFacets: () => `{ catalogFacets(storeId: "${a.storeId}") { vendors } }`,
  createProduct: () =>
    `mutation { createProduct(storeId: "${a.storeId}", input: ${PRODUCT_INPUT}) { id } }`,
  updateProduct: () =>
    `mutation { updateProduct(storeId: "${a.storeId}", id: "${target.productId}", input: ${PRODUCT_INPUT}) { id } }`,
  setProductsStatus: () =>
    `mutation { setProductsStatus(storeId: "${a.storeId}", ids: ["${target.productId}"], status: archived) }`,
  deleteProducts: () =>
    `mutation { deleteProducts(storeId: "${a.storeId}", ids: ["${target.productId}"]) }`,
  setProductMedia: () =>
    `mutation { setProductMedia(storeId: "${a.storeId}", productId: "${target.productId}", media: []) { id } }`,
  saveProductTranslation: () =>
    `mutation { saveProductTranslation(storeId: "${a.storeId}", productId: "${target.productId}",
      input: { locale: en, title: "Leak" }) { locale } }`,
  deleteProductTranslation: () =>
    `mutation { deleteProductTranslation(storeId: "${a.storeId}", productId: "${target.productId}", locale: en) }`,
  saveVariantMarketPrices: () =>
    `mutation { saveVariantMarketPrices(storeId: "${a.storeId}", productId: "${target.productId}", prices: []) { market } }`,
  collections: () => `{ collections(storeId: "${a.storeId}") { id } }`,
  collection: () => `{ collection(storeId: "${a.storeId}", id: "${target.collectionId}") { id } }`,
  collectionPreview: () =>
    `{ collectionPreview(storeId: "${a.storeId}",
      rules: { conditions: [{ field: title, operator: contains, value: "Sweep" }] }) { total } }`,
  createCollection: () =>
    `mutation { createCollection(storeId: "${a.storeId}", input: { title: "Leak", kind: manual }) { id } }`,
  updateCollection: () =>
    `mutation { updateCollection(storeId: "${a.storeId}", id: "${target.collectionId}",
      input: { title: "Leak", kind: manual }) { id } }`,
  deleteCollections: () =>
    `mutation { deleteCollections(storeId: "${a.storeId}", ids: ["${target.collectionId}"]) }`,
  setCollectionsPublished: () =>
    `mutation { setCollectionsPublished(storeId: "${a.storeId}", ids: ["${target.collectionId}"], published: false) }`,
  locations: () => `{ locations(accountId: "${a.accountId}") { id } }`,
  location: () => `{ location(accountId: "${a.accountId}", id: "${target.locationId}") { id } }`,
  transfers: () => `{ transfers(accountId: "${a.accountId}") { id } }`,
  transfer: () => `{ transfer(accountId: "${a.accountId}", id: "${target.transferId}") { id } }`,
  transferStock: () =>
    `{ transferStock(accountId: "${a.accountId}", route: { fromLocationId: "${target.locationId}",
      toLocationId: "${target.otherLocationId}", fromStoreId: "${a.storeId}", toStoreId: "${a.storeId}" }) { atSource } }`,
  storeLocations: () => `{ storeLocations(storeId: "${a.storeId}") { locationId } }`,
  storeInventorySettings: () =>
    `{ storeInventorySettings(storeId: "${a.storeId}") { fulfilmentRule } }`,
  inventoryMovements: () => `{ inventoryMovements(storeId: "${a.storeId}") { id } }`,
  locationStock: () =>
    `{ locationStock(accountId: "${a.accountId}", locationId: "${target.locationId}") { skus { sku } } }`,
  productImport: () =>
    `{ productImport(storeId: "${a.storeId}", id: "${target.importId}") { id } }`,
  requestProductImportUpload: () =>
    `mutation { requestProductImportUpload(storeId: "${a.storeId}", input: { fileName: "x.csv", byteSize: 10 }) { url } }`,
  scanProductImport: () =>
    `mutation { scanProductImport(storeId: "${a.storeId}", id: "${target.importId}") { id } }`,
  checkProductImport: () =>
    `mutation { checkProductImport(storeId: "${a.storeId}", id: "${target.importId}", mapping: [],
      options: { updateExisting: false, asDraft: true }) { id } }`,
  startProductImport: () =>
    `mutation { startProductImport(storeId: "${a.storeId}", id: "${target.importId}") { id } }`,
  backgroundJob: () => `{ backgroundJob(storeId: "${a.storeId}", id: "${target.jobId}") { id } }`,
  backgroundJobs: () => `{ backgroundJobs(storeId: "${a.storeId}") { id } }`,
  // The theme (P3-06a): the draft, its versions, saving, publishing and a preview.
  themeDraft: () => `{ themeDraft(storeId: "${a.storeId}") { settings } }`,
  themeVersions: () => `{ themeVersions(storeId: "${a.storeId}") { version } }`,
  saveThemeDraft: () =>
    `mutation { saveThemeDraft(storeId: "${a.storeId}", settings: {}) { settings } }`,
  publishTheme: () => `mutation { publishTheme(storeId: "${a.storeId}") { publishedVersion } }`,
  createThemePreview: () => `mutation { createThemePreview(storeId: "${a.storeId}") { token } }`,
  contentPages: () => `{ contentPages(storeId: "${a.storeId}") { id } }`,
  contentPage: () => `{ contentPage(storeId: "${a.storeId}", id: "${target.pageId}") { id } }`,
  createContentPage: () =>
    `mutation { createContentPage(storeId: "${a.storeId}", input: { title: { ar: "x" } }) { id } }`,
  updateContentPage: () =>
    `mutation { updateContentPage(storeId: "${a.storeId}", id: "${target.pageId}", input: { title: { ar: "x" } }) { id } }`,
  setContentPagesPublished: () =>
    `mutation { setContentPagesPublished(storeId: "${a.storeId}", ids: ["${target.pageId}"], published: false) }`,
  menus: () => `{ menus(storeId: "${a.storeId}") { id } }`,
  menu: () => `{ menu(storeId: "${a.storeId}", id: "${target.menuId}") { id } }`,
  createMenu: () =>
    `mutation { createMenu(storeId: "${a.storeId}", input: { title: { ar: "x" }, placement: none, items: [] }) { id } }`,
  updateMenu: () =>
    `mutation { updateMenu(storeId: "${a.storeId}", id: "${target.menuId}", input: { title: { ar: "x" }, placement: none, items: [] }) { id } }`,
  redirects: () => `{ redirects(storeId: "${a.storeId}") { total } }`,
  storePreferences: () =>
    `{ storePreferences(storeId: "${a.storeId}") { passwordSet trackers { trackerId } } }`,
  createRedirect: () =>
    `mutation { createRedirect(storeId: "${a.storeId}", input: { from: "/x", to: "/" }) { id } }`,
  updateRedirect: () =>
    `mutation { updateRedirect(storeId: "${a.storeId}", id: "${target.redirectId}", input: { from: "/x", to: "/" }) { id } }`,
  deleteRedirects: () =>
    `mutation { deleteRedirects(storeId: "${a.storeId}", ids: ["${target.redirectId}"]) }`,
  importRedirects: () =>
    `mutation { importRedirects(storeId: "${a.storeId}", rows: [{ from: "/x", to: "/" }]) { created } }`,
  searchSynonyms: () => `{ searchSynonyms(storeId: "${a.storeId}") { id } }`,
  // A store's billing (P5-12): its subscription, a plan change's preview, and its changes.
  storeBilling: () => `{ storeBilling(storeId: "${a.storeId}") { subscription { status } } }`,
  planChangePreview: () =>
    `{ planChangePreview(storeId: "${a.storeId}", planId: basic, period: monthly) { dueTodayCents } }`,
  startBillingCardSetup: () => `mutation { startBillingCardSetup(storeId: "${a.storeId}") }`,
  saveBillingCard: () =>
    `mutation { saveBillingCard(storeId: "${a.storeId}", setupRef: "x") { card { last4 } } }`,
  retryStorePayment: () => `mutation { retryStorePayment(storeId: "${a.storeId}") { status } }`,
  updateStorePlan: () =>
    `mutation { updateStorePlan(storeId: "${a.storeId}", planId: basic, period: monthly) { status } }`,
  scheduleSubscriptionEnd: () =>
    `mutation { scheduleSubscriptionEnd(storeId: "${a.storeId}", choice: cancel) { status } }`,
  createSearchSynonyms: () =>
    `mutation { createSearchSynonyms(storeId: "${a.storeId}", words: ["a", "b"]) { id } }`,
  updateSearchSynonyms: () =>
    `mutation { updateSearchSynonyms(storeId: "${a.storeId}", id: "${target.synonymGroupId}", words: ["a", "b"]) { id } }`,
  deleteSearchSynonyms: () =>
    `mutation { deleteSearchSynonyms(storeId: "${a.storeId}", ids: ["${target.synonymGroupId}"]) }`,
  saveStorePreferences: () =>
    `mutation { saveStorePreferences(storeId: "${a.storeId}", input: { passwordEnabled: false }) { passwordSet } }`,
  deleteMenu: () => `mutation { deleteMenu(storeId: "${a.storeId}", id: "${target.menuId}") }`,
  storeDomains: () => `{ storeDomains(storeId: "${a.storeId}") { domains { id } } }`,
  addStoreDomain: () =>
    `mutation { addStoreDomain(storeId: "${a.storeId}", hostname: "other.example.org") { id } }`,
  verifyStoreDomain: () =>
    `mutation { verifyStoreDomain(storeId: "${a.storeId}", id: "${target.domainId}") { id } }`,
  storePaymentSettings: () => `{ storePaymentSettings(storeId: "${a.storeId}") { codEnabled } }`,
  storeCheckoutSettings: () => `{ storeCheckoutSettings(storeId: "${a.storeId}") { orderNotes } }`,
  storeTaxRegions: () => `{ storeTaxRegions(storeId: "${a.storeId}") { id } }`,
  storeTaxSettings: () => `{ storeTaxSettings(storeId: "${a.storeId}") { pricesIncludeTax } }`,
  saveStoreTaxRegion: () =>
    `mutation { saveStoreTaxRegion(storeId: "${a.storeId}", regionId: "${target.taxRegionId}", input: { country: "JO", taxName: "x", rateBasisPoints: 1 }) { id } }`,
  deleteStoreTaxRegion: () =>
    `mutation { deleteStoreTaxRegion(storeId: "${a.storeId}", regionId: "${target.taxRegionId}") }`,
  saveStoreTaxSettings: () =>
    `mutation { saveStoreTaxSettings(storeId: "${a.storeId}", input: { pricesIncludeTax: false }) { pricesIncludeTax } }`,
  storeShippingZones: () => `{ storeShippingZones(storeId: "${a.storeId}") { id } }`,
  storeShippingPackages: () => `{ storeShippingPackages(storeId: "${a.storeId}") { id } }`,
  storeCarriers: () => `{ storeCarriers(storeId: "${a.storeId}") { appId } }`,
  storeApps: () => `{ storeApps(storeId: "${a.storeId}") { listing { id } } }`,
  appConnections: () => `{ appConnections(storeId: "${a.storeId}", category: payments) { appId } }`,
  storePayouts: () => `{ storePayouts(storeId: "${a.storeId}") { appId } }`,
  orderLabelQuotes: () =>
    `{ orderLabelQuotes(storeId: "${a.storeId}", orderId: "${target.orderId}", locationId: "${target.orderId}", weightGrams: 500) { codAmount } }`,
  storeCodRemittances: () =>
    `{ storeCodRemittances(storeId: "${a.storeId}") { waiting { count } } }`,
  unpaidOrderTotals: () =>
    `{ unpaidOrderTotals(storeId: "${a.storeId}", paymentMethod: bank_transfer) { count } }`,
  appSetup: () => `{ appSetup(storeId: "${a.storeId}", appId: "stripe") { currencies } }`,
  appConnection: () => `{ appConnection(storeId: "${a.storeId}", appId: "stripe") { appId } }`,
  storeVerification: () => `{ storeVerification(storeId: "${a.storeId}") { status legalName } }`,
  storeOrders: () => `{ storeOrders(storeId: "${a.storeId}") { total } }`,
  storeOrderUsage: () => `{ storeOrderUsage(storeId: "${a.storeId}") { ordersThisMonth } }`,
  storeSales: () =>
    `{ storeSales(storeId: "${a.storeId}", period: today, timeZone: "UTC") { currency } }`,
  storeOrder: () => `{ storeOrder(storeId: "${a.storeId}", orderId: "${target.orderId}") { id } }`,
  storeReturns: () => `{ storeReturns(storeId: "${a.storeId}") { page } }`,
  storeCustomers: () => `{ storeCustomers(storeId: "${a.storeId}") { total } }`,
  storeCustomer: () =>
    `{ storeCustomer(storeId: "${a.storeId}", customerId: "${target.customerId}") { id } }`,
  createCustomer: () =>
    `mutation { createCustomer(storeId: "${a.storeId}", input: { firstName: "x", phone: "+962790009999" }) { id } }`,
  updateCustomer: () =>
    `mutation { updateCustomer(storeId: "${a.storeId}", customerId: "${target.customerId}", input: { firstName: "x", phone: "+962790009998" }) { id } }`,
  saveCustomerAddress: () =>
    `mutation { saveCustomerAddress(storeId: "${a.storeId}", customerId: "${target.customerId}", input: { address: { firstName: "x", lastName: "y", address1: "z", city: "Amman", region: "JO-AM", country: "JO" } }) { id } }`,
  deleteCustomerAddress: () =>
    `mutation { deleteCustomerAddress(storeId: "${a.storeId}", customerId: "${target.customerId}", addressId: "${target.customerAddressId}") { id } }`,
  addCustomerNote: () =>
    `mutation { addCustomerNote(storeId: "${a.storeId}", customerId: "${target.customerId}", body: "x") { id } }`,
  storeMessageSettings: () => `{ storeMessageSettings(storeId: "${a.storeId}") { message } }`,
  storeMessagePreview: () =>
    `{ storeMessagePreview(storeId: "${a.storeId}", message: orderConfirmation, locale: ar) { subject } }`,
  storeAlertPreferences: () => `{ storeAlertPreferences(storeId: "${a.storeId}") { alert } }`,
  saveStoreMessageSetting: () =>
    `mutation { saveStoreMessageSetting(storeId: "${a.storeId}", message: orderConfirmation, input: { emailEnabled: false, whatsappEnabled: false }) { message } }`,
  storeCartCheckouts: () => `{ storeCartCheckouts(storeId: "${a.storeId}") { page } }`,
  storeCartRecoverySummary: () =>
    `{ storeCartRecoverySummary(storeId: "${a.storeId}") { currency } }`,
  storeCartRecovery: () => `{ storeCartRecovery(storeId: "${a.storeId}") { enabled } }`,
  sendCartReminder: () =>
    `mutation { sendCartReminder(storeId: "${a.storeId}", checkoutId: "${target.cartCheckoutId}") { id } }`,
  saveStoreCartRecovery: () =>
    `mutation { saveStoreCartRecovery(storeId: "${a.storeId}", enabled: false, delayHours: 6) { enabled } }`,
  saveStoreAlertPreference: () =>
    `mutation { saveStoreAlertPreference(storeId: "${a.storeId}", alert: newOrder, enabled: false) { alert } }`,
  storeReturn: () =>
    `{ storeReturn(storeId: "${a.storeId}", returnId: "${target.returnId}") { order { id } } }`,
  orderFulfillmentLocations: () =>
    `{ orderFulfillmentLocations(storeId: "${a.storeId}", orderId: "${target.orderId}") { name } }`,
  markOrderPaid: () =>
    `mutation { markOrderPaid(storeId: "${a.storeId}", orderId: "${target.orderId}") { id } }`,
  confirmOrderManually: () =>
    `mutation { confirmOrderManually(storeId: "${a.storeId}", orderId: "${target.orderId}") { id } }`,
  cancelOrder: () =>
    `mutation { cancelOrder(storeId: "${a.storeId}", orderId: "${target.orderId}", reason: "x") { id } }`,
  createOrderFulfillment: () =>
    `mutation { createOrderFulfillment(storeId: "${a.storeId}", orderId: "${target.orderId}", input: { locationId: "${target.locationId}", lines: [] }) { id } }`,
  createOrderReturn: () =>
    `mutation { createOrderReturn(storeId: "${a.storeId}", orderId: "${target.orderId}", input: { lines: [], reason: "x" }) { id } }`,
  markOrderReturnReceived: () =>
    `mutation { markOrderReturnReceived(storeId: "${a.storeId}", orderId: "${target.orderId}", partId: "${target.returnId}") { id } }`,
  createOrderRefund: () =>
    `mutation { createOrderRefund(storeId: "${a.storeId}", orderId: "${target.orderId}", input: { method: cash, reason: "x", amount: 1 }) { id } }`,
  approveOrderReturn: () =>
    `mutation { approveOrderReturn(storeId: "${a.storeId}", orderId: "${target.orderId}", partId: "${target.returnId}") { id } }`,
  rejectOrderReturn: () =>
    `mutation { rejectOrderReturn(storeId: "${a.storeId}", orderId: "${target.orderId}", partId: "${target.returnId}") { id } }`,
  closeOrderReturn: () =>
    `mutation { closeOrderReturn(storeId: "${a.storeId}", orderId: "${target.orderId}", partId: "${target.returnId}") { id } }`,
  approveOrderRefund: () =>
    `mutation { approveOrderRefund(storeId: "${a.storeId}", orderId: "${target.orderId}", partId: "${target.refundId}") { id } }`,
  rejectOrderRefund: () =>
    `mutation { rejectOrderRefund(storeId: "${a.storeId}", orderId: "${target.orderId}", partId: "${target.refundId}") { id } }`,
  markFulfillmentDelivered: () =>
    `mutation { markFulfillmentDelivered(storeId: "${a.storeId}", orderId: "${target.orderId}", fulfillmentId: "${target.fulfillmentId}") { id } }`,
  addOrderNote: () =>
    `mutation { addOrderNote(storeId: "${a.storeId}", orderId: "${target.orderId}", note: "x") { id } }`,
  saveShippingZone: () =>
    `mutation { saveShippingZone(storeId: "${a.storeId}", zoneId: "${target.shippingZoneId}", input: { name: "x", countries: ["JO"], rates: [{ name: "x", price: 1 }] }) { id } }`,
  updateShippingZoneCod: () =>
    `mutation { updateShippingZoneCod(storeId: "${a.storeId}", zoneId: "${target.shippingZoneId}", input: { codEnabled: true, codFee: 1 }) { id } }`,
  saveShippingPackage: () =>
    `mutation { saveShippingPackage(storeId: "${a.storeId}", packageId: "${target.shippingPackageId}", input: { name: "x", lengthCm: 1, widthCm: 1, heightCm: 1, weightGrams: 0 }) { id } }`,
  deleteShippingPackage: () =>
    `mutation { deleteShippingPackage(storeId: "${a.storeId}", packageId: "${target.shippingPackageId}") }`,
  deleteShippingZone: () =>
    `mutation { deleteShippingZone(storeId: "${a.storeId}", zoneId: "${target.shippingZoneId}") }`,
  installApp: () =>
    `mutation { installApp(storeId: "${a.storeId}", appId: "smsa", planId: "free") { appId } }`,
  uninstallApp: () => `mutation { uninstallApp(storeId: "${a.storeId}", appId: "dhl") }`,
  connectApp: () =>
    `mutation { connectApp(storeId: "${a.storeId}", appId: "stripe", mode: test, credentials: [{ name: "secretKey", value: "sk_test_sim_x" }]) { appId } }`,
  checkAppConnection: () =>
    `mutation { checkAppConnection(storeId: "${a.storeId}", appId: "stripe") { appId } }`,
  disconnectApp: () => `mutation { disconnectApp(storeId: "${a.storeId}", appId: "stripe") }`,
  connectWhatsappNumber: () =>
    `mutation { connectWhatsappNumber(storeId: "${a.storeId}", code: "sim_ok", wabaId: "41", phoneNumberId: "42") { appId } }`,
  retryWhatsappTemplates: () =>
    `mutation { retryWhatsappTemplates(storeId: "${a.storeId}") { name } }`,
  whatsappTemplates: () => `{ whatsappTemplates(storeId: "${a.storeId}") { name } }`,
  whatsappSends: () => `{ whatsappSends(storeId: "${a.storeId}") { id } }`,
  whatsappSignup: () => `{ whatsappSignup(storeId: "${a.storeId}") { appId } }`,
  approveAppAccess: () =>
    `mutation { approveAppAccess(storeId: "${a.storeId}", appId: "dhl") { appId } }`,
  saveVerificationBusiness: () =>
    `mutation { saveVerificationBusiness(storeId: "${a.storeId}", input: { businessType: company, country: "JO", legalName: "x", registrationNumber: "1", industry: "x", monthlySales: under5k, registeredAddress: "x", incorporatedOn: "2023-03-14" }) { status } }`,
  saveVerificationOwner: () =>
    `mutation { saveVerificationOwner(storeId: "${a.storeId}", ownerId: "${target.verificationOwnerId}", input: { fullName: "x", role: director, ownershipPercent: 100, nationality: "JO" }) { id } }`,
  deleteVerificationOwner: () =>
    `mutation { deleteVerificationOwner(storeId: "${a.storeId}", ownerId: "${target.verificationOwnerId}") }`,
  startOwnerIdentityCheck: () =>
    `mutation { startOwnerIdentityCheck(storeId: "${a.storeId}", ownerId: "${target.verificationOwnerId}") }`,
  requestVerificationDocumentUpload: () =>
    `mutation { requestVerificationDocumentUpload(storeId: "${a.storeId}", input: { kind: addressProof, fileName: "x.pdf", byteSize: 10 }) { url } }`,
  confirmVerificationDocument: () =>
    `mutation { confirmVerificationDocument(storeId: "${a.storeId}", kind: commercialRegistration) { id } }`,
  submitStoreVerification: () =>
    `mutation { submitStoreVerification(storeId: "${a.storeId}") { status } }`,
  saveStorePaymentSettings: () =>
    `mutation { saveStorePaymentSettings(storeId: "${a.storeId}", input: { codEnabled: false }) { codEnabled } }`,
  saveStoreCheckoutSettings: () =>
    `mutation { saveStoreCheckoutSettings(storeId: "${a.storeId}", input: { orderNotes: false }) { orderNotes } }`,
  verifyStoreSenderDomain: () =>
    `mutation { verifyStoreSenderDomain(storeId: "${a.storeId}") { domain } }`,
  setPrimaryStoreDomain: () =>
    `mutation { setPrimaryStoreDomain(storeId: "${a.storeId}", id: "${target.domainId}") { primaryHost } }`,
  removeStoreDomain: () =>
    `mutation { removeStoreDomain(storeId: "${a.storeId}", id: "${target.domainId}") }`,
  deleteContentPages: () =>
    `mutation { deleteContentPages(storeId: "${a.storeId}", ids: ["${target.pageId}"]) }`,
  cancelBackgroundJob: () =>
    `mutation { cancelBackgroundJob(storeId: "${a.storeId}", id: "${target.jobId}") { id } }`,
  storeStockLocations: () => `{ storeStockLocations(storeId: "${a.storeId}") { onHand } }`,
  storeLowStock: () => `{ storeLowStock(storeId: "${a.storeId}") { count } }`,
  storeStock: () =>
    `{ storeStock(storeId: "${a.storeId}", filter: { locationId: "${target.locationId}" }) { total } }`,
  productStock: () =>
    `{ productStock(storeId: "${a.storeId}", productIds: ["${target.productId}"]) { available } }`,
  createLocation: () =>
    `mutation { createLocation(accountId: "${a.accountId}", input: { name: "Leak", kind: warehouse, country: JO }) { id } }`,
  updateLocation: () =>
    `mutation { updateLocation(accountId: "${a.accountId}", id: "${target.locationId}",
      input: { name: "Leak", kind: warehouse, country: JO }) { id } }`,
  setLocationArchived: () =>
    `mutation { setLocationArchived(accountId: "${a.accountId}", id: "${target.otherLocationId}", archived: true) { id } }`,
  linkStoreLocation: () =>
    `mutation { linkStoreLocation(storeId: "${a.storeId}", locationId: "${target.locationId}") { locationId } }`,
  createStoreLocation: () =>
    `mutation { createStoreLocation(storeId: "${a.storeId}", input: { name: "Leak", kind: retail, country: JO }) { locationId } }`,
  updateStoreLocation: () =>
    `mutation { updateStoreLocation(storeId: "${a.storeId}", locationId: "${target.locationId}",
      input: { pickup: true }) { locationId } }`,
  reorderStoreLocations: () =>
    `mutation { reorderStoreLocations(storeId: "${a.storeId}",
      locationIds: ["${target.otherLocationId}", "${target.locationId}"]) { locationId } }`,
  unlinkStoreLocation: () =>
    `mutation { unlinkStoreLocation(storeId: "${a.storeId}", locationId: "${target.otherLocationId}") { locationId } }`,
  saveStoreInventorySettings: () =>
    `mutation { saveStoreInventorySettings(storeId: "${a.storeId}",
      input: { fulfilmentRule: closest, protectOtherStores: false }) { fulfilmentRule } }`,
  adjustInventory: () =>
    `mutation { adjustInventory(storeId: "${a.storeId}", input: { locationId: "${target.locationId}",
      variantId: "${target.variantId}", delta: -5, reason: theft }) { onHand } }`,
  createTransfer: () =>
    `mutation { createTransfer(accountId: "${a.accountId}", send: true, input: {
      fromLocationId: "${target.locationId}", toLocationId: "${target.otherLocationId}",
      fromStoreId: "${a.storeId}", toStoreId: "${a.storeId}", reason: restock,
      lines: [{ variantId: "${target.variantId}", quantity: 1 }] }) { id } }`,
  sendTransfer: () =>
    `mutation { sendTransfer(accountId: "${a.accountId}", id: "${target.transferId}") { id } }`,
  receiveTransfer: () =>
    `mutation { receiveTransfer(accountId: "${a.accountId}", id: "${target.transferId}") { id } }`,
  cancelTransfer: () =>
    `mutation { cancelTransfer(accountId: "${a.accountId}", id: "${target.transferId}") { id } }`,
  requestMediaUpload: () =>
    `mutation { requestMediaUpload(storeId: "${a.storeId}",
      input: { fileName: "x.png", contentType: "image/png", byteSize: 10 }) { url } }`,
  confirmMediaUpload: () =>
    `mutation { confirmMediaUpload(storeId: "${a.storeId}", mediaId: "${target.mediaId}") { id } }`,
  deleteMedia: () =>
    `mutation { deleteMedia(storeId: "${a.storeId}", mediaId: "${target.mediaId}") }`,
  transferAccountOwnership: () =>
    `mutation { transferAccountOwnership(accountId: "${a.accountId}",
      newOwnerUserId: "${b.userId}", confirmation: "TRANSFER") }`,
};

// Root fields with an argument of type ID.
function listIdTakingRootFields(): string[] {
  return [schema.getQueryType(), schema.getMutationType()].flatMap((type) =>
    Object.values(type?.getFields() ?? {})
      .filter((field) => field.args.some((arg) => getNamedType(arg.type).name === 'ID'))
      .map((field) => field.name),
  );
}

// What account A sees of itself, to prove nothing changed.
async function readAccountSnapshot(): Promise<unknown> {
  const result = await runAs(
    a,
    `{ store(id: "${a.storeId}") { name status plan setupStep }
       accountRoles(accountId: "${a.accountId}") { roles { id name } }
       teamMembers(accountId: "${a.accountId}") { userId isOwner stores { storeId roleId } }
       teamInvitations(accountId: "${a.accountId}") { id }
       product(storeId: "${a.storeId}", id: "${target.productId}") {
         title status media { id } translations { locale title } marketPrices { market priceMinor } }
       collection(storeId: "${a.storeId}", id: "${target.collectionId}") {
         title published productCount products { id } }
       locations(accountId: "${a.accountId}") { id name archived onHand stores { storeId priority pickup } }
       transfer(accountId: "${a.accountId}", id: "${target.transferId}") { status units }
       storeInventorySettings(storeId: "${a.storeId}") { fulfilmentRule protectOtherStores } }`,
  );
  expect(result.errors).toBeUndefined();
  return result.data;
}

describe('GraphQL isolation sweep', () => {
  it('covers every root field that takes an id', () => {
    expect(Object.keys(OUTSIDER_CALLS).sort()).toEqual(listIdTakingRootFields().sort());
  });

  it('refuses another account’s owner on every id-taking field, and changes nothing', async () => {
    const before = await readAccountSnapshot();
    const leaks: string[] = [];
    for (const [field, build] of Object.entries(OUTSIDER_CALLS)) {
      const result = await runAs(b, build());
      const code = result.errors?.[0]?.extensions['code'];
      const value = (result.data as Record<string, unknown> | null)?.[field] ?? null;
      const refused = code === 'FORBIDDEN' || code === 'NOT_FOUND';
      if (value !== null || !(refused || (field === 'store' && !result.errors))) {
        leaks.push(`${field}: ${JSON.stringify(result)}`);
      }
    }
    expect(leaks).toEqual([]);
    expect(await readAccountSnapshot()).toEqual(before);
  });

  it('refuses A’s product and image through B’s own store (mixed ids)', async () => {
    const read = await runAs(
      b,
      `{ product(storeId: "${b.storeId}", id: "${target.productId}") { id } }`,
    );
    expect(read.errors?.[0]?.extensions['code']).toBe('NOT_FOUND');
    const deleted = await runAs(
      b,
      `mutation { deleteProducts(storeId: "${b.storeId}", ids: ["${target.productId}"]) }`,
    );
    expect(deleted.data).toEqual({ deleteProducts: 0 });
    const media = await runAs(
      b,
      `mutation { confirmMediaUpload(storeId: "${b.storeId}", mediaId: "${target.mediaId}") { id } }`,
    );
    expect(media.errors?.[0]?.extensions['code']).toBe('NOT_FOUND');
    const own = await runAs(
      b,
      `mutation { createProduct(storeId: "${b.storeId}", input: ${PRODUCT_INPUT}) { id } }`,
    );
    const ownId = (own.data as { createProduct: { id: string } }).createProduct.id;
    const attached = await runAs(
      b,
      `mutation { setProductMedia(storeId: "${b.storeId}", productId: "${ownId}",
        media: [{ mediaId: "${target.mediaId}" }]) { id } }`,
    );
    expect(attached.errors?.[0]?.extensions).toMatchObject({
      code: 'VALIDATION',
      field: '0.mediaId',
    });
  });

  it('refuses A’s store inside B’s own account (mixed ids)', async () => {
    const invited = await runAs(
      b,
      `mutation { inviteTeamMember(accountId: "${b.accountId}", input: { email: "${newEmail()}",
        expiresInDays: 7, twoFactorRequired: false,
        stores: [{ storeId: "${a.storeId}", roleId: "${target.otherRoleId}" }] }) { id } }`,
    );
    expect(invited.data).toBeNull();
    expect(invited.errors?.length).toBeGreaterThan(0);
  });
});
