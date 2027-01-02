// Phase 5's done criterion (docs/tasks/P5-000-phase-5-analysis.md §5; P5-16): a hundred paid
// stores, locally, through the simulators, against the real API, worker and database. Each
// store has its own owner and opens as a seller (P4); its business is verified the way a
// merchant fills it and the platform's reviewer decides it; it saves a card and its trial's
// end charges the first invoice; then it connects Stripe (simulated) and a shopper pays a card
// order on the app's page. Every store's order, invoice and verification stay its own.
import { expect, test, type Browser, type Page } from '@playwright/test';
import {
  createSimulatedBillingGateway,
  recordBillingNotice,
  runSubscriptionStep,
} from '@zkzok/core/billing';
import { readFieldCipherConfig } from '@zkzok/core/field-cipher';
import { createS3MediaStorage, readMediaConfig } from '@zkzok/core/media';
import {
  addPlatformStaff,
  approvePlatformVerification,
  markPlatformDocument,
  startPlatformReview,
} from '@zkzok/core/platform';
import {
  saveTestVerification,
  TEST_PAYMENT_KEYS,
  type TestVerificationDependencies,
} from '@zkzok/core/testing/verification';
import { createSimulatedIdentityVerifier, submitStoreVerification } from '@zkzok/core/verification';
import {
  closeDatabaseClient,
  createDatabaseClient,
  runInTenantContext,
  type DatabaseClient,
} from '@zkzok/db';
import { readTestMatrix } from '@zkzok/testing';
import { uploadWithForm } from '@zkzok/testing/images';
import { ADMIN_URL, requestGraphqlAsPage, signInAsNewUser } from './session.ts';
import { openSellingStore, placePaidCardOrder } from './shop-orders.ts';

/** How many stores are paid. */
const STORES = Number(process.env['HUNDRED_STORES'] ?? 100);
/** How many stores open at once, each in its own browser context. */
const AT_ONCE = 5;
/** The documents a company's verification holds, each approved by the reviewer. */
const DOCUMENTS = ['commercialRegistration', 'addressProof', 'articles', 'bankLetter'] as const;

/** What the test shares between stores. */
interface PlatformSide {
  readonly database: DatabaseClient;
  readonly verification: TestVerificationDependencies;
  readonly gateway: ReturnType<typeof createSimulatedBillingGateway>;
  /** The platform's reviewer (ops). */
  readonly reviewerId: string;
}

/** What a paid store ends with. */
interface PaidStore {
  readonly storeId: string;
  readonly orderNumber: number;
  readonly invoiceNumber: string;
}

/**
 * Reads the signed-in person's id.
 *
 * @param page - Their page.
 * @returns The id.
 */
async function readViewerId(page: Page): Promise<string> {
  const answer = (await requestGraphqlAsPage(page, '{ viewer { id } }', {})) as {
    viewer: { id: string };
  };
  return answer.viewer.id;
}

/**
 * Makes a new person the platform's reviewer, as `pnpm platform:staff add` does.
 *
 * @param browser - The browser, for the person's own context.
 * @returns Their id.
 */
async function createReviewer(browser: Browser): Promise<string> {
  const context = await browser.newContext();
  try {
    const page = await context.newPage();
    const email = await signInAsNewUser(page, { withStore: false });
    const owner = createDatabaseClient(process.env['DATABASE_OWNER_URL'] ?? '', {
      applicationName: 'admin-e2e-owner',
    });
    try {
      await addPlatformStaff(owner, email, 'ops');
    } finally {
      await closeDatabaseClient(owner);
    }
    return await readViewerId(page);
  } finally {
    await context.close();
  }
}

/**
 * Opens one paid store: a seller (P4), verified, subscribed and charged, taking a card order.
 *
 * @param page - A new owner's page.
 * @param platform - The database, the simulators and the reviewer.
 * @returns The store, its card order and its paid invoice.
 */
async function openPaidStore(page: Page, platform: PlatformSide): Promise<PaidStore> {
  const { storeId, variantId } = await openSellingStore(page);
  const owner = await readViewerId(page);

  // The business, the director's identity, four documents and the bank account, sent for
  // review; the platform's reviewer approves each document, then the business.
  await saveTestVerification(platform.verification, owner, storeId);
  await submitStoreVerification(platform.database, owner, storeId);
  await startPlatformReview(platform.database, platform.reviewerId, storeId);
  for (const kind of DOCUMENTS) {
    await markPlatformDocument(platform.database, platform.reviewerId, storeId, kind, {
      approved: true,
    });
  }
  await approvePlatformVerification(platform.database, platform.reviewerId, storeId);

  // A card saved from the billing gateway's page; the trial's end charges the first invoice.
  const { store } = (await requestGraphqlAsPage(
    page,
    'query ($storeId: ID!) { store(id: $storeId) { accountId } }',
    { storeId },
  )) as { store: { accountId: string } };
  await requestGraphqlAsPage(
    page,
    'mutation ($storeId: ID!, $setupRef: String!) { saveBillingCard(storeId: $storeId, setupRef: $setupRef) { card { last4 } } }',
    { storeId, setupRef: platform.gateway.signCardSetup(store.accountId, '4242') },
  );
  const trial = (await requestGraphqlAsPage(
    page,
    'query ($storeId: ID!) { storeBilling(storeId: $storeId) { subscription { trialEndsAt } } }',
    { storeId },
  )) as { storeBilling: { subscription: { trialEndsAt: string } } };
  const renewed = await runInTenantContext(
    platform.database,
    { accountId: store.accountId },
    (tx) =>
      runSubscriptionStep(
        tx,
        platform.gateway,
        storeId,
        new Date(trial.storeBilling.subscription.trialEndsAt),
        recordBillingNotice,
      ),
  );
  expect(renewed).toBe('trial');
  const billing = (await requestGraphqlAsPage(
    page,
    'query ($storeId: ID!) { storeBilling(storeId: $storeId) { subscription { status } invoices { number status } } }',
    { storeId },
  )) as {
    storeBilling: {
      subscription: { status: string };
      invoices: { number: string; status: string }[];
    };
  };
  expect(billing.storeBilling.subscription.status).toBe('active');
  expect(billing.storeBilling.invoices.map((invoice) => invoice.status)).toEqual(['paid']);

  // Stripe (simulated) installed and connected with its test keys; a shopper pays by card.
  await requestGraphqlAsPage(
    page,
    'mutation ($storeId: ID!) { installApp(storeId: $storeId, appId: "stripe", planId: "free") { appId } }',
    { storeId },
  );
  await requestGraphqlAsPage(
    page,
    `mutation ($storeId: ID!, $credentials: [AppCredentialInput!]!) {
      connectApp(storeId: $storeId, appId: "stripe", mode: test, credentials: $credentials) { status }
    }`,
    {
      storeId,
      credentials: Object.entries(TEST_PAYMENT_KEYS).map(([name, value]) => ({ name, value })),
    },
  );
  const orderNumber = await placePaidCardOrder(page, storeId, variantId);
  const { storeOrders } = (await requestGraphqlAsPage(
    page,
    'query ($storeId: ID!) { storeOrders(storeId: $storeId) { items { number paymentStatus } } }',
    { storeId },
  )) as { storeOrders: { items: { number: number; paymentStatus: string }[] } };
  // Its own store holds its order alone, paid.
  expect(storeOrders.items).toEqual([{ number: orderNumber, paymentStatus: 'paid' }]);
  return {
    storeId,
    orderNumber,
    invoiceNumber: billing.storeBilling.invoices[0]?.number ?? '',
  };
}

test('a hundred stores are verified, pay their plan and sell by card', async ({
  browser,
}, testInfo) => {
  // Once: the criterion is about the stores, not the browsers.
  test.skip(
    readTestMatrix(testInfo.project.name).locale !== 'ar' ||
      testInfo.project.name.startsWith('pixel'),
  );
  test.setTimeout(STORES * 15_000);
  const database = createDatabaseClient(process.env['DATABASE_URL'] ?? '', {
    applicationName: 'admin-e2e-hundred',
  });
  try {
    const platform: PlatformSide = {
      database,
      verification: {
        database,
        storage: createS3MediaStorage(readMediaConfig(process.env).storage),
        cipher: readFieldCipherConfig(process.env),
        verifier: createSimulatedIdentityVerifier(`${ADMIN_URL}/api/identity-checks`),
        upload: async (form, bytes) =>
          (await uploadWithForm(form, bytes, 'application/octet-stream')).ok,
      },
      // The API's own simulated gateway: the same secret signs the card setup it accepts.
      gateway: createSimulatedBillingGateway({
        secret: process.env['AUTH_SECRET'] ?? '',
        pageUrl: `${ADMIN_URL}/api/billing-simulator`,
      }),
      reviewerId: await createReviewer(browser),
    };
    const paid: PaidStore[] = [];
    for (let first = 0; first < STORES; first += AT_ONCE) {
      const batch = await Promise.all(
        Array.from({ length: Math.min(AT_ONCE, STORES - first) }, async () => {
          const context = await browser.newContext();
          try {
            return await openPaidStore(await context.newPage(), platform);
          } finally {
            await context.close();
          }
        }),
      );
      paid.push(...batch);
    }
    expect(paid).toHaveLength(STORES);
    expect(new Set(paid.map((store) => store.storeId)).size).toBe(STORES);
    // Each invoice its own: numbers are platform-wide and never shared.
    expect(new Set(paid.map((store) => store.invoiceNumber)).size).toBe(STORES);
  } finally {
    await closeDatabaseClient(database);
  }
});
