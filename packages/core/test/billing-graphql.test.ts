// A store's billing through the admin's GraphQL API and the platform's billing services
// (docs/tasks/P5-12-billing.md, screens 39, 92, 130 and 131): reading needs `settings: view`
// and changing `settings: edit`; the changes are in the account's activity log; without a
// gateway no card is saved; the platform's staff read the plans and the failed payments, and
// only ops and finance change a plan.
import {
  closeDatabaseClient,
  createDatabaseClient,
  readDatabaseConfig,
  runInTenantContext,
} from '@zkzok/db';
import { afterAll, describe, expect, it } from 'vitest';
import {
  createSimulatedBillingGateway,
  readStoreBilling,
  runSubscriptionStep,
  saveCardFromSetup,
} from '../src/modules/billing/index.ts';
import {
  addPlatformStaff,
  listPlatformBillingPlans,
  listPlatformDunning,
  PlatformError,
  publishPlatformPlan,
  readPlatformBillingSummary,
  savePlatformPlanDraft,
  type PlatformRole,
} from '../src/modules/platform/index.ts';
import { readData, runAs } from './graphql-harness.ts';
import { createPerson } from './identity-harness.ts';
import { addMemberWithRole, client, createCatalogStore } from './store-harness.ts';

const gateway = createSimulatedBillingGateway({
  secret: 'billing-graphql-secret',
  pageUrl: 'http://127.0.0.1:3000/billing-simulator',
});
const billing = { gateway, notify: (): Promise<void> => Promise.resolve() };
const DAY = 24 * 60 * 60 * 1000;

const STORE_BILLING = `query ($storeId: ID!) { storeBilling(storeId: $storeId) {
  subscription { planId period status priceCents cancelAtPeriodEnd }
  plan { id staffSeats } card { last4 } usage { staffSeats locations } invoices { number } } }`;
const SAVE_CARD = `mutation ($storeId: ID!, $setupRef: String!) {
  saveBillingCard(storeId: $storeId, setupRef: $setupRef) { card { brand last4 } charge { status } } }`;
const CHANGE_PLAN = `mutation ($storeId: ID!) {
  updateStorePlan(storeId: $storeId, planId: advanced, period: yearly) { planId period status } }`;
const SCHEDULE = `mutation ($storeId: ID!) {
  scheduleSubscriptionEnd(storeId: $storeId, choice: cancel) { cancelAtPeriodEnd } }`;
const ACTIVITY = `query ($accountId: ID!) { activityLog(accountId: $accountId, first: 20) {
  events { action details } } }`;

/**
 * Reads a result's first error code.
 *
 * @param result - The result.
 * @param result.errors - Its errors.
 * @returns The code.
 */
function readErrorCode(result: {
  errors?: readonly { extensions: Record<string, unknown> }[];
}): unknown {
  return result.errors?.[0]?.extensions['code'];
}

describe('billing in the admin API', () => {
  it('reads and changes a store’s subscription, and records each change', async () => {
    const { owner, storeId, accountId } = await createCatalogStore();
    const { storeBilling } = readData<{
      storeBilling: { subscription: { status: string }; usage: { staffSeats: number }; card: null };
    }>(
      await runAs(owner, `{ billingPlans { id } }`).then(() =>
        runAs(owner, STORE_BILLING, { storeId }),
      ),
    );
    expect(storeBilling).toMatchObject({
      subscription: { status: 'trial' },
      usage: { staffSeats: 0 },
      card: null,
    });

    const setupRef = gateway.signCardSetup(accountId, '4242');
    expect(readErrorCode(await runAs(owner, SAVE_CARD, { storeId, setupRef }))).toBe('UNAVAILABLE');
    const saved = readData<{ saveBillingCard: { card: { last4: string }; charge: null } }>(
      await runAs(owner, SAVE_CARD, { storeId, setupRef }, { billing }),
    );
    expect(saved.saveBillingCard).toMatchObject({ card: { last4: '4242' }, charge: null });
    expect(
      readData<{ updateStorePlan: unknown }>(
        await runAs(owner, CHANGE_PLAN, { storeId }, { billing }),
      ),
    ).toEqual({ updateStorePlan: { planId: 'advanced', period: 'yearly', status: 'trial' } });
    readData(await runAs(owner, SCHEDULE, { storeId }, { billing }));

    const { activityLog } = readData<{
      activityLog: { events: { action: string; details: string }[] };
    }>(await runAs(owner, ACTIVITY, { accountId }));
    const actions = activityLog.events.map((event) => [
      event.action,
      JSON.parse(event.details) as Record<string, unknown>,
    ]);
    expect(actions).toEqual(
      expect.arrayContaining([
        ['store.cardSaved', expect.objectContaining({ last4: '4242' }) as unknown],
        [
          'store.planChanged',
          expect.objectContaining({ plan: 'advanced', period: 'yearly' }) as unknown,
        ],
        ['store.subscriptionScheduled', expect.objectContaining({ choice: 'cancel' }) as unknown],
      ]),
    );
  });

  it('refuses a person who may not see or change the store’s settings', async () => {
    const { owner, storeId, accountId } = await createCatalogStore();
    const support = await addMemberWithRole(owner, accountId, storeId, 'support');
    expect(readErrorCode(await runAs(support, STORE_BILLING, { storeId }))).toBe('FORBIDDEN');
    expect(readErrorCode(await runAs(support, CHANGE_PLAN, { storeId }, { billing }))).toBe(
      'FORBIDDEN',
    );
    const stranger = await createPerson({ name: 'Stranger' });
    expect(readErrorCode(await runAs(stranger.userId, STORE_BILLING, { storeId }))).toBe(
      'NOT_FOUND',
    );
  });
});

describe('billing in the platform', () => {
  const config = readDatabaseConfig({
    DATABASE_URL: process.env['TEST_DATABASE_URL'],
    DATABASE_OWNER_URL: process.env['TEST_DATABASE_OWNER_URL'],
  });
  const ownerClient = createDatabaseClient(config.DATABASE_OWNER_URL, {
    applicationName: 'billing-platform-test-owner',
  });
  afterAll(async () => {
    await closeDatabaseClient(ownerClient);
  });

  /**
   * Adds a new person as platform staff.
   *
   * @param role - Their role.
   * @returns Their id.
   */
  async function createStaff(role: PlatformRole): Promise<string> {
    const person = await createPerson({ name: `Billing ${role}` });
    await addPlatformStaff(ownerClient, person.email, role);
    return person.userId;
  }

  it('lets ops and finance save and publish a plan’s draft, and risk only read', async () => {
    const [finance, risk] = await Promise.all([createStaff('finance'), createStaff('risk')]);
    const plans = await listPlatformBillingPlans(client, risk);
    const advanced = plans.find((plan) => plan.id === 'advanced');
    expect(advanced).toBeDefined();
    if (!advanced) return;
    // The same terms again: other tests read these prices.
    const terms = {
      monthlyCents: advanced.monthlyCents,
      yearlyCents: advanced.yearlyCents,
      trialDays: advanced.trialDays,
      staffSeats: advanced.staffSeats,
      locations: advanced.locations,
    };
    const refusal = await savePlatformPlanDraft(client, risk, 'advanced', terms).catch(
      (error: unknown) => error,
    );
    expect(refusal).toBeInstanceOf(PlatformError);
    expect(refusal).toMatchObject({ code: 'FORBIDDEN' });
    await expect(
      savePlatformPlanDraft(client, finance, 'advanced', {
        ...terms,
        yearlyCents: terms.monthlyCents * 13,
      }),
    ).rejects.toMatchObject({ code: 'VALIDATION', field: 'yearlyCents' });
    await expect(savePlatformPlanDraft(client, finance, 'gold', terms)).rejects.toMatchObject({
      code: 'NOT_FOUND',
    });
    const drafted = await savePlatformPlanDraft(client, finance, 'advanced', terms);
    expect(drafted.find((plan) => plan.id === 'advanced')?.draft).toEqual(terms);
    const published = await publishPlatformPlan(client, finance, 'advanced');
    expect(published.find((plan) => plan.id === 'advanced')).toMatchObject({
      ...terms,
      draft: null,
    });
    await expect(publishPlatformPlan(client, finance, 'advanced')).rejects.toMatchObject({
      code: 'INVALID_STATE',
    });
  });

  it('lists a store whose payment failed, and counts the subscriptions', async () => {
    const risk = await createStaff('risk');
    const store = await createCatalogStore();
    const { subscription } = await readStoreBilling(client, store.owner, store.storeId);
    const trialEnd = subscription.trialEndsAt ?? new Date();
    await saveCardFromSetup(
      client,
      gateway,
      store.owner,
      store.storeId,
      gateway.signCardSetup(store.accountId, '0002'),
      billing.notify,
      new Date(trialEnd.getTime() - DAY),
    );
    await runInTenantContext(client, { accountId: store.accountId }, (tx) =>
      runSubscriptionStep(tx, gateway, store.storeId, trialEnd, billing.notify),
    );
    let found;
    for (let page = 1; !found; page += 1) {
      const { rows, total } = await listPlatformDunning(client, risk, page);
      found = rows.find((row) => row.storeId === store.storeId);
      if (page * 25 >= total) break;
    }
    expect(found).toMatchObject({ status: 'pastDue', attempts: 1, declineCode: 'card_declined' });
    const summary = await readPlatformBillingSummary(client, risk);
    expect(summary.byStatus.find((row) => row.status === 'pastDue')?.subscriptions).toBeGreaterThan(
      0,
    );
    expect(summary.monthlyRecurringCents).toBeGreaterThan(0);
  });
});
