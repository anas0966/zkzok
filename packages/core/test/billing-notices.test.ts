// The owner's billing notices (docs/tasks/P5-12-billing.md, part 2): each change records its
// notice in the outbox with the change itself, and the worker's consumer emails the receipt
// (173) or the reminder to the store's people who see its settings, in the store's language.
import {
  closeDatabaseClient,
  createDatabaseClient,
  readDatabaseConfig,
  runInTenantContext,
} from '@zkzok/db';
import { sql } from 'drizzle-orm';
import { afterAll, describe, expect, it } from 'vitest';
import {
  BILLING_EMAIL_CATALOGS,
  createBillingEmailConsumer,
  createSimulatedBillingGateway,
  readStoreBilling,
  recordBillingNotice,
  renderBillingEmail,
  runSubscriptionStep,
  saveCardFromSetup,
  type BillingEmail,
} from '../src/modules/billing/index.ts';
import type { OutgoingEmail } from '../src/modules/mail/index.ts';
import { createPerson } from './identity-harness.ts';
import { client, createCatalogStore } from './store-harness.ts';

const gateway = createSimulatedBillingGateway({
  secret: 'billing-notices-secret',
  pageUrl: 'http://127.0.0.1:3000/billing-simulator',
});
const DAY = 24 * 60 * 60 * 1000;
const config = readDatabaseConfig({
  DATABASE_URL: process.env['TEST_DATABASE_URL'],
  DATABASE_OWNER_URL: process.env['TEST_DATABASE_OWNER_URL'],
});
const ownerClient = createDatabaseClient(config.DATABASE_OWNER_URL, {
  applicationName: 'billing-notices-test-owner',
});
afterAll(async () => {
  await closeDatabaseClient(ownerClient);
});

const RECEIPT: BillingEmail = {
  kind: 'paid',
  storeName: 'Urban Threads',
  billingUrl: 'https://admin.test/s/1/settings/billing',
  planId: 'pro',
  card: { brand: 'visa', last4: '4242' },
  nextBillAt: new Date('2027-02-01T00:00:00Z'),
  invoice: {
    number: 'INV-2027-001',
    totalCents: 6900,
    periodStart: new Date('2027-01-01T00:00:00Z'),
    periodEnd: new Date('2027-02-01T00:00:00Z'),
    lines: [
      { kind: 'plan', details: { plan: 'pro' }, amountCents: 7900 },
      { kind: 'credit', details: {}, amountCents: -1000 },
    ],
  },
};

describe('billing emails', () => {
  it('has the same messages in both languages', () => {
    expect(Object.keys(BILLING_EMAIL_CATALOGS.ar).sort()).toEqual(
      Object.keys(BILLING_EMAIL_CATALOGS.en).sort(),
    );
  });

  it('renders the receipt with its lines, total, card and next bill', () => {
    const email = renderBillingEmail(RECEIPT, 'en');
    // The emails wrap each value in isolation marks for the reader's direction.
    const text = email.text.replace(/[⁦-⁩]/gu, '');
    expect(email.subject).toContain('Receipt for');
    expect(text).toContain('INV-2027-001');
    expect(text).toContain('$79.00');
    expect(text).toContain('-$10.00');
    expect(text).toContain('$69.00');
    expect(text).toContain('VISA •••• 4242');
    expect(email.html).toContain('href="https://admin.test/s/1/settings/billing"');
    expect(renderBillingEmail(RECEIPT, 'ar').html).toContain('dir="rtl"');
  });

  it('renders each reminder, leading to the billing page', () => {
    for (const kind of ['failed', 'retryFailed', 'locked', 'trialEnded'] as const) {
      const email = renderBillingEmail({ ...RECEIPT, kind }, 'en');
      expect(email.subject).toContain('Urban Threads');
      expect(email.html).toContain('https://admin.test/s/1/settings/billing');
    }
    expect(renderBillingEmail({ ...RECEIPT, kind: 'failed' }, 'en').text).toContain('INV-2027-001');
  });
});

describe('billing notices', () => {
  it('records the receipt in the outbox with the payment, and emails the store’s people', async () => {
    const person = await createPerson({ name: 'Billing Owner' });
    const store = await createCatalogStore(person.userId);
    const { subscription } = await readStoreBilling(client, store.owner, store.storeId);
    const trialEnd = subscription.trialEndsAt ?? new Date();
    await saveCardFromSetup(
      client,
      gateway,
      store.owner,
      store.storeId,
      gateway.signCardSetup(store.accountId, '4242'),
      recordBillingNotice,
      new Date(trialEnd.getTime() - DAY),
    );
    await runInTenantContext(client, { accountId: store.accountId }, (tx) =>
      runSubscriptionStep(tx, gateway, store.storeId, trialEnd, recordBillingNotice),
    );
    const events = await ownerClient.db.execute<{ kind: string; payload: Record<string, unknown> }>(
      sql`select kind, payload from outbox_events where store_id = ${store.storeId} and kind like 'billing.%'`,
    );
    expect(events.map((event) => event.kind)).toEqual(['billing.paid']);

    const sent: OutgoingEmail[] = [];
    const consumer = createBillingEmailConsumer({
      database: client,
      mailer: {
        sendMail: (email) => {
          sent.push(email);
          return Promise.resolve();
        },
        close: () => undefined,
      },
      adminUrl: 'https://admin.test',
    });
    await consumer.handle({
      deliveryId: 1,
      eventId: 1,
      storeId: store.storeId,
      kind: 'billing.paid',
      payload: events[0]?.payload ?? {},
      attempts: 1,
      createdAt: new Date(),
    });
    expect(sent.map((email) => email.to)).toEqual([person.email]);
    expect(sent[0]?.html).toContain(`https://admin.test/s/${store.storeId}/settings/billing`);
    expect(sent[0]?.text).toMatch(/INV-\d{4}-\d+/u);
  });
});
