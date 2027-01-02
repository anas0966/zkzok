// Shipping apps against the real API and the shipping simulator (docs/tasks/
// P5-08-shipping-interface.md): an owner installs Aramex (simulated) and connects it with the
// store's own carrier keys (25b); settings · shipping (42) shows it connected, takes a package
// size, and the zone's rate becomes live from Aramex with a backup price (121); a shopper's
// cash-on-delivery order is priced by Aramex at checkout; the owner buys its label on the
// fulfil page (57), with the packing slip to print; the carrier's signed webhooks move the
// shipment to delivered and pay the cash over; the payouts page (70) shows it remitted. In
// both languages, on a phone and a computer.
import { expect, test, type Page } from '@playwright/test';
import { createShippingSimulatorKeys } from '@zkzok/core/shipping';
import { expectNoAccessibilityViolations, readTestMatrix } from '@zkzok/testing';
import { ADMIN_URL, TEXT, matchMessage, requestGraphqlAsPage } from './session.ts';
import { openOrderFulfilPage, openStockedStore, placeCartOrder } from './shop-orders.ts';
import { API_URL, startShopperCart } from '@zkzok/testing';

/**
 * Asks the shipping simulator to send the store's Aramex a signed event, as the carrier would.
 *
 * @param page - Any page (for its request context).
 * @param event - The store and the tracking or remittance event.
 * @returns Resolves once the API took it.
 */
async function sendCarrierEvent(page: Page, event: Record<string, unknown>): Promise<void> {
  const { apiKey } = createShippingSimulatorKeys(process.env['AUTH_SECRET'] ?? '');
  const sent = await page.request.post(`${API_URL}/shipping-simulator/events`, {
    headers: { authorization: `Bearer ${apiKey}` },
    // eslint-disable-next-line id-denylist -- Playwright's request option name.
    data: { appId: 'aramex', ...event },
  });
  expect(await sent.json()).toMatchObject({ delivered: true });
}

test('an owner ships with a connected courier: live rate, label, tracking and COD', async ({
  page,
}, testInfo) => {
  test.setTimeout(150_000);
  const { locale } = readTestMatrix(testInfo.project.name);
  const text = TEXT[locale];
  const { storeId, variantId } = await openStockedStore(page);
  await requestGraphqlAsPage(
    page,
    'mutation ($storeId: ID!) { installApp(storeId: $storeId, appId: "aramex", planId: "free") { appId } }',
    { storeId },
  );

  // 42: Aramex installed, waiting for its keys.
  await page.goto(`${ADMIN_URL}/s/${storeId}/settings/shipping`);
  await expect(
    page.getByText(text['sales.shipping.carriers.title'], { exact: true }),
  ).toBeVisible();
  await page.getByRole('link', { name: text['sales.shipping.carriers.connect'] }).click();

  // 25b: the store's own Aramex account; its webhook address takes the tracking.
  await expect(
    page.getByText(matchMessage(text['apps.connect.shipping.tagline'], { app: 'Aramex' })),
  ).toBeVisible();
  await page.getByLabel(text['apps.connect.field.accountNumber'], { exact: true }).fill('123456');
  await page
    .getByLabel(text['apps.connect.field.apiKey'], { exact: true })
    .fill('ship_test_sim_FAKEe2ekey01');
  await page.getByRole('button', { name: text['apps.connect.keys.save'] }).click();
  await expect(
    page.getByText(matchMessage(text['apps.connect.keys.saved'], { hint: 'ey01' })),
  ).toBeVisible();
  await expect(page.getByText(`/shipping/v1/webhooks/aramex/${storeId}`)).toBeVisible();
  await expectNoAccessibilityViolations(page, testInfo);

  // 42: connected; a package size, the default for live rates.
  await page.goto(`${ADMIN_URL}/s/${storeId}/settings/shipping`);
  await expect(
    page.getByText(text['sales.shipping.carriers.connected'], { exact: true }),
  ).toBeVisible();
  await page.getByRole('button', { name: text['sales.shipping.packages.add'] }).click();
  const box = page.getByRole('dialog', { name: text['sales.shipping.packages.addTitle'] });
  await box.getByLabel(text['sales.shipping.packages.name'], { exact: true }).fill('Poly mailer');
  await box.getByLabel(text['sales.shipping.packages.lengthCm'], { exact: true }).fill('35');
  await box.getByLabel(text['sales.shipping.packages.widthCm'], { exact: true }).fill('45');
  await box.getByLabel(text['sales.shipping.packages.heightCm'], { exact: true }).fill('2');
  await expectNoAccessibilityViolations(page, testInfo);
  await box.getByRole('button', { name: text['common.save'], exact: true }).click();
  await expect(page.getByText('Poly mailer', { exact: true })).toBeVisible();

  // 121: Standard becomes live from Aramex, 5 JOD when it doesn't answer.
  await page
    .getByRole('button', {
      name: matchMessage(text['sales.shipping.table.actions'], { name: 'Jordan' }),
    })
    .click();
  await page.getByRole('menuitem', { name: text['sales.shipping.editZone'] }).click();
  const zone = page.getByRole('dialog');
  await zone.getByRole('combobox', { name: text['sales.shipping.rate.kind'] }).click();
  await page.getByRole('option', { name: text['sales.shipping.rate.kindLive'] }).click();
  await zone.getByLabel(text['sales.shipping.rate.fallback'], { exact: true }).fill('5');
  await expectNoAccessibilityViolations(page, testInfo);
  await zone.getByRole('button', { name: text['sales.shipping.dialog.save'] }).click();
  const zones = page.getByRole('table').first();
  await expect(
    zones.getByText(text['sales.shipping.condition.atCheckout'], { exact: true }),
  ).toBeVisible();

  // A shopper pays on delivery; Aramex prices the shipping at checkout.
  const cart = await startShopperCart(page.request, storeId, variantId);
  const number = await placeCartOrder(page, storeId, cart, {
    firstName: 'Rana',
    paymentMethod: 'cod',
  });

  // The order, confirmed, then shipped with an Aramex label (57).
  await openOrderFulfilPage(page, text, storeId, number);
  await page
    .getByRole('radio', { name: /Aramex/u })
    .first()
    .click();
  await expect(
    page.getByText(matchMessage(text['fulfill.summaryLabel'], { carrier: 'Aramex' })),
  ).toBeVisible();
  await expect(page.getByRole('link', { name: text['fulfill.packingSlip'] })).toHaveAttribute(
    'href',
    new RegExp(`/orders/[\\w-]+/packing-slip$`, 'u'),
  );
  await expectNoAccessibilityViolations(page, testInfo);
  await page.getByRole('button', { name: text['fulfill.submitLabel'] }).click();
  await expect(page.getByText(text['fulfill.toast.done'], { exact: true })).toBeVisible();

  // Back on the order: the label's status, tracking page and label, the cash with the courier.
  await expect(
    page.getByText(text['shipments.tracking.labelCreated'], { exact: true }),
  ).toBeVisible();
  await expect(page.getByRole('link', { name: text['shipments.trackLink'] })).toBeVisible();
  // The carrier's reference is in its label's address; the cash is the order's total.
  const orderId = /orders\/([\w-]+)/u.exec(page.url())?.[1] ?? '';
  const read = await requestGraphqlAsPage(
    page,
    'query ($storeId: ID!, $orderId: ID!) { storeOrder(storeId: $storeId, orderId: $orderId) { fulfillments { labelUrl codAmount } } }',
    { storeId, orderId },
  );
  const [shipment] = (
    read['storeOrder'] as {
      fulfillments: { labelUrl: string | null; codAmount: number | null }[];
    }
  ).fulfillments;
  const shipmentRef = /labels\/([\w-]+)\.pdf/u.exec(shipment?.labelUrl ?? '')?.[1] ?? '';
  const codAmount = shipment?.codAmount ?? 0;
  expect(shipmentRef).not.toBe('');
  expect(codAmount).toBeGreaterThan(49_000);
  await expectNoAccessibilityViolations(page, testInfo);

  // Aramex delivers it and pays the cash over, each through its signed webhook.
  await sendCarrierEvent(page, { storeId, tracking: { shipmentRef, status: 'delivered' } });
  await sendCarrierEvent(page, {
    storeId,
    remittance: { currency: 'JOD', shipments: [{ shipmentRef, amount: codAmount }] },
  });
  await page.reload();
  await expect(
    page.getByText(text['shipments.status.delivered'], { exact: true }).first(),
  ).toBeVisible();

  // 70: the delivery's cash, remitted by Aramex.
  await page.goto(`${ADMIN_URL}/s/${storeId}/payouts`);
  await page.getByRole('tab', { name: text['sales.payouts.tab.cod'] }).click();
  await expect(page.getByText(/RMT-/u).first()).toBeVisible();
  // The table scrolls in its own box: the page stays as wide as the screen (P5-16).
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= document.documentElement.clientWidth,
    ),
  ).toBe(true);
  await expect(page.getByText(text['sales.payouts.cod.withCourier'], { exact: true })).toHaveCount(
    0,
  );
  await expectNoAccessibilityViolations(page, testInfo);
});
