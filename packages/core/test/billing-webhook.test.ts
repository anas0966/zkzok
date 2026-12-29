// A charge that waited for the bank, settled by the billing webhook (docs/tasks/P5-12-billing.md,
// part 1b), on the simulated gateway: the bank's confirmation pays the invoice and starts the
// period once, a replay changes nothing, a refusal leaves the invoice open, and a forged or
// unknown webhook touches nothing.
import { runInTenantContext } from '@zkzok/db';
import { describe, expect, it } from 'vitest';
import {
  createSimulatedBillingGateway,
  readStoreBilling,
  runSubscriptionStep,
  saveCardFromSetup,
  SIMULATED_SIGNATURE_HEADER,
  syncBillingWebhook,
  type BillingNotice,
} from '../src/modules/billing/index.ts';
import { client, createCatalogStore } from './store-harness.ts';

const gateway = createSimulatedBillingGateway({
  secret: 'billing-webhook-secret',
  pageUrl: 'http://127.0.0.1:3000/billing-simulator',
});
const DAY = 24 * 60 * 60 * 1000;

/**
 * Creates a store whose first charge, at its trial's end, waits for the bank (card 3220).
 *
 * @returns The store, the charge's reference, and the trial's end.
 */
async function createWaitingStore() {
  const store = await createCatalogStore();
  const { subscription } = await readStoreBilling(client, store.owner, store.storeId);
  const trialEnd = subscription.trialEndsAt ?? new Date();
  const notices: BillingNotice[] = [];
  const notify = (notice: BillingNotice): Promise<void> => {
    notices.push(notice);
    return Promise.resolve();
  };
  await saveCardFromSetup(
    client,
    gateway,
    store.owner,
    store.storeId,
    gateway.signCardSetup(store.accountId, '3220'),
    notify,
    new Date(trialEnd.getTime() - DAY),
  );
  await runInTenantContext(client, { accountId: store.accountId }, (tx) =>
    runSubscriptionStep(tx, gateway, store.storeId, trialEnd, notify),
  );
  const billing = await readStoreBilling(client, store.owner, store.storeId, trialEnd);
  const actionUrl = billing.lastDecline?.actionUrl ?? '';
  const ref = new URL(actionUrl).searchParams.get('confirm') ?? '';
  return { ...store, ref, trialEnd, notices, notify, billing };
}

/**
 * Sends the simulator's confirmation of a charge to the webhook.
 *
 * @param ref - The charge.
 * @param status - The bank's answer.
 * @param notify - Where the owner is told.
 * @param signature - A signature to send instead of the genuine one.
 * @returns What the webhook did.
 */
function sendConfirmation(
  ref: string,
  status: 'succeeded' | 'failed',
  notify: (notice: BillingNotice) => Promise<void>,
  signature?: string,
) {
  const signed = gateway.signChargeConfirmation(ref, status);
  const headers = new Headers({ [SIMULATED_SIGNATURE_HEADER]: signature ?? signed.signature });
  return syncBillingWebhook(client, gateway, headers, signed.body, notify);
}

describe('the billing webhook', () => {
  it('pays the waiting invoice once the bank confirms, and only once', async () => {
    const store = await createWaitingStore();
    expect(store.billing.openInvoice?.status).toBe('open');
    expect(store.ref).toMatch(/^ch_sim_/u);

    expect(await sendConfirmation(store.ref, 'succeeded', store.notify, 'forged')).toBe('ignored');
    expect(
      await sendConfirmation('ch_sim_000000000000000000000000', 'succeeded', store.notify),
    ).toBe('unknown');
    expect(await sendConfirmation(store.ref, 'succeeded', store.notify)).toBe('paid');
    expect(await sendConfirmation(store.ref, 'succeeded', store.notify)).toBe('unchanged');

    const billing = await readStoreBilling(client, store.owner, store.storeId, store.trialEnd);
    expect(billing.openInvoice).toBeNull();
    expect(billing.subscription.status).toBe('active');
    expect(billing.invoices[0]?.status).toBe('paid');
    expect(store.notices.filter((notice) => notice.kind === 'paid')).toHaveLength(1);
  });

  it('leaves the invoice open when the bank refuses', async () => {
    const store = await createWaitingStore();
    expect(await sendConfirmation(store.ref, 'failed', store.notify)).toBe('failed');
    const billing = await readStoreBilling(client, store.owner, store.storeId, store.trialEnd);
    expect(billing.openInvoice?.status).toBe('open');
    expect(billing.lastDecline?.declineCode).toBe('authentication_failed');
    // A refusal is final: a late confirmation of the same charge changes nothing more.
    expect(await sendConfirmation(store.ref, 'failed', store.notify)).toBe('unchanged');
  });
});
