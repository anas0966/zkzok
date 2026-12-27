// Card payments in the admin against the real API, the worker app and the payment simulator
// (docs/tasks/P5-05-checkout-payments.md, P5-06-payment-apps.md): a verified store installs
// Stripe (simulated); settings · payments (40) shows it not connected; the owner connects it
// with test keys on its page (25b), a key of the other mode refused first; a shopper pays a
// card order on the app's page; its page shows the attempt, and a refund to the original
// payment (58) is processing until the app confirms it, then refunded; the payouts page (70)
// reads the app's balance and payouts; disconnecting takes the keys away. In both languages,
// on a phone and a computer.
import { expect, test } from '@playwright/test';
import { markTestStoreVerified } from '@zkzok/core/testing/verification';
import { closeDatabaseClient, createDatabaseClient } from '@zkzok/db';
import { expectNoAccessibilityViolations, readTestMatrix } from '@zkzok/testing';
import { ADMIN_URL, TEXT, matchMessage, requestGraphqlAsPage } from './session.ts';
import { findOrderLink, openSellingStore, placePaidCardOrder } from './shop-orders.ts';

test('an owner takes a card payment and refunds it to the card', async ({ page }, testInfo) => {
  // A store set up, an order paid through the app, a refund sent and settled by it.
  test.setTimeout(120_000);
  const { locale } = readTestMatrix(testInfo.project.name);
  const text = TEXT[locale];
  const { storeId, variantId } = await openSellingStore(page);
  // The platform's review approved the business (P5-04); then the owner installs Stripe.
  const client = createDatabaseClient(process.env['DATABASE_URL'] ?? '', {
    applicationName: 'e2e',
  });
  try {
    await markTestStoreVerified(client, storeId);
  } finally {
    await closeDatabaseClient(client);
  }
  await requestGraphqlAsPage(
    page,
    'mutation ($storeId: ID!) { installApp(storeId: $storeId, appId: "stripe", planId: "free") { appId } }',
    { storeId },
  );

  // 40: Stripe installed but not connected, the other payment apps to install.
  await page.goto(`${ADMIN_URL}/s/${storeId}/settings/payments`);
  await expect(page.getByText('Stripe', { exact: true })).toBeVisible();
  await expect(
    page.getByText(text['apps.payments.state.notConnected'], { exact: true }),
  ).toBeVisible();
  await expect(page.getByRole('link', { name: text['apps.payments.install'] })).toHaveCount(2);
  await expectNoAccessibilityViolations(page, testInfo);

  // 25b: a live key in test mode is refused and nothing is saved; the test keys connect it.
  await page.getByRole('link', { name: text['apps.payments.connect'] }).click();
  await expect(page.getByRole('heading', { name: text['apps.connect.keys.title'] })).toBeVisible();
  await page
    .getByLabel(text['apps.connect.field.publishableKey'], { exact: true })
    .fill('pk_test_sim_e2ekeys01');
  await page
    .getByLabel(text['apps.connect.field.secretKey'], { exact: true })
    .fill('sk_live_sim_e2ekeys01');
  await page.getByRole('button', { name: text['apps.connect.keys.save'] }).click();
  await expect(page.getByText(text['apps.connect.error.MODE_MISMATCH'])).toBeVisible();
  await expectNoAccessibilityViolations(page, testInfo);
  await page
    .getByLabel(text['apps.connect.field.secretKey'], { exact: true })
    .fill('sk_test_sim_e2ekeys01');
  await page.getByRole('button', { name: text['apps.connect.keys.save'] }).click();
  await expect(page.getByText(text['apps.connect.testAlert.title'])).toBeVisible();
  // The secret never comes back: only its last 4 characters.
  await expect(
    page.getByText(matchMessage(text['apps.connect.keys.saved'], { hint: 'ys01' })),
  ).toBeVisible();
  await expect(page.getByLabel(text['apps.connect.field.secretKey'], { exact: true })).toHaveValue(
    '',
  );
  await expect(page.getByText(`/payments/v1/webhooks/stripe/${storeId}`)).toBeVisible();
  await expectNoAccessibilityViolations(page, testInfo);
  await page.goto(`${ADMIN_URL}/s/${storeId}/settings/payments`);
  await expect(
    page.getByText(text['apps.payments.state.connected'], { exact: true }),
  ).toBeVisible();

  // A shopper pays by card on the app's page: the order is paid and confirmed.
  const number = await placePaidCardOrder(page, storeId, variantId);
  await page.goto(`${ADMIN_URL}/s/${storeId}/orders`);
  await findOrderLink(page, number).first().click();
  const attempts = page.getByRole('region', { name: text['orders.attempts.title'] });
  await expect(
    attempts.getByText(matchMessage(text['orders.attempts.row'], { number: '1', app: 'Stripe' })),
  ).toBeVisible();
  await expect(
    attempts.getByText(text['orders.attempts.status.succeeded'], { exact: true }),
  ).toBeVisible();
  await expectNoAccessibilityViolations(page, testInfo);

  // 58: back to the card through the app, processing until it confirms.
  await page.getByRole('button', { name: text['orders.action.refund'], exact: true }).click();
  const dialog = page.getByRole('dialog');
  await expect(
    dialog.getByRole('radio', { name: text['refund.method.original_payment'] }),
  ).toBeChecked();
  await dialog.getByLabel(text['refund.amount'], { exact: true }).fill('5');
  await dialog.getByLabel(text['refund.reason'], { exact: true }).fill('Late delivery');
  await expectNoAccessibilityViolations(page, testInfo);
  await dialog.getByRole('button', { name: /5/u }).click();
  await expect(page.getByRole('dialog')).toBeHidden();
  // The worker sends it to the app, whose signed webhook completes it.
  await expect
    .poll(
      async () => {
        await page.reload();
        await expect(page.getByText(text['parts.refunds'], { exact: true })).toBeVisible();
        return page.getByText(text['refundStatus.completed'], { exact: true }).count();
      },
      { timeout: 30_000 },
    )
    .toBeGreaterThan(0);

  // 70: from the payouts card on 40, Stripe's balance and payouts read live (the simulator's
  // sample figures), the couriers' card waiting for the courier apps, no dispute.
  await page.goto(`${ADMIN_URL}/s/${storeId}/settings/payments`);
  await page.getByRole('link', { name: text['sales.payments.payouts.open'] }).click();
  await expect(
    page.getByRole('heading', { level: 1, name: text['sales.payouts.title'] }),
  ).toBeVisible();
  await expect(page.getByText(/125[.,٫]500/u).first()).toBeVisible();
  await expect(page.getByText('Simulator Bank •••• 0000').first()).toBeVisible();
  await expect(page.getByText(text['sales.payouts.card.codNote'], { exact: true })).toBeVisible();
  await expect(
    page.getByText(text['sales.payouts.card.noDisputes'], { exact: true }),
  ).toBeVisible();
  await expectNoAccessibilityViolations(page, testInfo);

  // Disconnecting deletes the keys: 40 shows it not connected again.
  await page.goto(`${ADMIN_URL}/s/${storeId}/apps/stripe`);
  await page.getByRole('button', { name: text['apps.connect.disconnect'], exact: true }).click();
  await page
    .getByRole('dialog')
    .getByRole('button', { name: text['apps.connect.disconnectDialog.confirm'], exact: true })
    .click();
  await expect(
    page.getByText(text['apps.connect.state.notConnected'], { exact: true }),
  ).toBeVisible();
});
