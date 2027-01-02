// A store's own WhatsApp number against the real API, worker and simulator
// (docs/tasks/P5-10-whatsapp.md, part 2): the owner installs WhatsApp Business, connects
// through the connect window (the simulator stands in for Meta), Meta approves the templates
// by a signed event, the next order's message goes from the store's number, and Meta's "read"
// shows by it. 47 says the store's number sends, with each message's review. In both
// languages.
import { randomInt } from 'node:crypto';
import { expect, test, type Page } from '@playwright/test';
import { createSimulatedMetaSecrets, SIMULATED_WHATSAPP_NUMBER } from '@zkzok/core/notifications';
import { expectNoAccessibilityViolations, readTestMatrix, waitForEmail } from '@zkzok/testing';
import { ADMIN_URL, TEXT, matchMessage, requestGraphqlAsPage } from './session.ts';
import { openSellingStore, placeShopperOrder } from './shop-orders.ts';
import { API_URL } from '@zkzok/testing';

/**
 * Asks the simulator to report, as Meta would, through the platform's signed webhook.
 *
 * @param page - Any page (for its request context).
 * @param events - The account and what happened.
 */
async function reportFromMeta(page: Page, events: object): Promise<void> {
  const { verifyToken } = createSimulatedMetaSecrets(process.env['AUTH_SECRET'] ?? '');
  const sent = await page.request.post(`${API_URL}/whatsapp-simulator/events`, {
    headers: { authorization: `Bearer ${verifyToken}`, 'content-type': 'application/json' },
    // eslint-disable-next-line id-denylist -- Playwright's request option name.
    data: events,
  });
  expect(sent.status()).toBe(200);
}

test('an owner connects the store’s WhatsApp number and the next order’s message goes from it', async ({
  page,
}, testInfo) => {
  const { locale } = readTestMatrix(testInfo.project.name);
  const text = TEXT[locale];
  const { storeId, variantId } = await openSellingStore(page);
  await requestGraphqlAsPage(
    page,
    'mutation ($storeId: ID!) { installApp(storeId: $storeId, appId: "whatsapp", planId: "free") { appId } }',
    { storeId },
  );

  // The app's page (25b for messaging), not connected yet.
  await page.goto(`${ADMIN_URL}/s/${storeId}/apps/whatsapp`);
  await expect(page.getByRole('heading', { level: 1, name: 'WhatsApp Business' })).toBeVisible();
  await expect(
    page.getByText(text['apps.connect.state.notConnected'], { exact: true }),
  ).toBeVisible();
  await expectNoAccessibilityViolations(page, testInfo);

  // The connect window: the simulator stands in for Meta, in the admin's language.
  const opening = page.context().waitForEvent('page');
  await page.getByRole('button', { name: text['apps.whatsapp.connect.button'] }).click();
  const signup = await opening;
  await signup.waitForLoadState();
  await expect(signup.locator('html')).toHaveAttribute('lang', locale);
  const config = JSON.parse((await signup.locator('#signup-config').textContent()) ?? '{}') as {
    simulated: { wabaId: string };
  };
  await signup.locator('#signup-finish').click();
  await expect(page.getByText(text['apps.whatsapp.connect.done'], { exact: true })).toBeVisible();
  await expect(page.getByText(SIMULATED_WHATSAPP_NUMBER, { exact: true })).toBeVisible();
  await expect(page.getByText(text['apps.whatsapp.status.pending'], { exact: true })).toHaveCount(
    10,
  );

  // Meta approves every template.
  await reportFromMeta(page, { account: config.simulated.wabaId, templates: 'APPROVED' });
  await page.reload();
  await expect(page.getByText(text['apps.whatsapp.status.approved'], { exact: true })).toHaveCount(
    10,
  );
  await expectNoAccessibilityViolations(page, testInfo);

  // 47 says the store's number sends, with each message's review.
  await page.goto(`${ADMIN_URL}/s/${storeId}/settings/notifications`);
  await expect(
    page.getByText(
      matchMessage(text['notifications.customer.whatsappFrom'], {
        number: SIMULATED_WHATSAPP_NUMBER,
      }),
    ),
  ).toBeVisible();
  await expect(
    page.getByLabel(
      matchMessage(text['notifications.whatsappTemplate.label'], {
        message: text['notifications.message.orderConfirmation'],
        status: text['notifications.whatsappTemplate.approved'],
      }),
    ),
  ).toBeVisible();
  await expectNoAccessibilityViolations(page, testInfo);

  // The next order's confirmation goes from the store's number.
  const phone = `+96279${String(randomInt(1e7)).padStart(7, '0')}`;
  await placeShopperOrder(page, storeId, variantId, {
    firstName: 'Rana',
    paymentMethod: 'bank_transfer',
    phone,
  });
  const message = await waitForEmail(`${phone.slice(1)}@whatsapp.local`, { timeoutMs: 30_000 });
  expect(message.subject).toBe(`[whatsapp ${SIMULATED_WHATSAPP_NUMBER}] orderConfirmation`);

  // Meta reports it read; the app's page shows it by the message, masked.
  await reportFromMeta(page, {
    account: config.simulated.wabaId,
    statuses: [{ id: 'latest', status: 'read' }],
  });
  await page.goto(`${ADMIN_URL}/s/${storeId}/apps/whatsapp`);
  const sends = page.getByRole('table').last();
  await expect(sends.getByText(text['apps.whatsapp.delivery.read'], { exact: true })).toBeVisible();
  await expect(sends.getByText(text['apps.whatsapp.message.orderConfirmation'])).toBeVisible();
  await expect(sends.getByText(phone.slice(1))).toHaveCount(0);
});
