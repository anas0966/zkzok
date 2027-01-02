// The abandoned checkouts screen (63) against the real API and worker
// (docs/tasks/P4-10-abandoned-checkouts.md, P4-10b): a shopper leaves their email at the
// checkout; the owner sends the reminder by hand; the worker's email (170) reaches Mailpit with
// the cart's link; the link brings the cart back, its order makes the checkout recovered on the
// screen; and the recovery settings are saved. In both languages, on a phone and a computer.
import { randomInt } from 'node:crypto';
import { expect, test } from '@playwright/test';
import { expectNoAccessibilityViolations, readTestMatrix, waitForEmail } from '@zkzok/testing';
import { ADMIN_URL, TEXT, matchMessage } from './session.ts';
import { openSellingStore, placeCartOrder } from './shop-orders.ts';
import { API_URL, buildShopperHeaders, startShopperCart } from '@zkzok/testing';

test('the owner reminds a shopper who left the checkout, and their order counts as recovered', async ({
  page,
}, testInfo) => {
  const { locale } = readTestMatrix(testInfo.project.name);
  const text = TEXT[locale];
  const { storeId, variantId } = await openSellingStore(page);

  // A shopper types their email at the checkout and leaves.
  const email = `away-${String(randomInt(1e9))}@example.com`;
  const cartToken = await startShopperCart(page.request, storeId, variantId);
  const contact = await page.request.put(
    `${API_URL}/checkout/v1/stores/${storeId}/cart/contact?locale=en`,
    {
      headers: buildShopperHeaders(cartToken),
      // eslint-disable-next-line id-denylist -- Playwright's request option name.
      data: { email, firstName: 'Rana', lastName: 'Haddad' },
    },
  );
  expect(await contact.json()).toEqual({ saved: true });

  // The owner sees it and sends the reminder by hand.
  await page.goto(`${ADMIN_URL}/s/${storeId}/orders`);
  await page.getByRole('link', { name: text['orders.abandonedLink'] }).click();
  await expect(
    page.getByRole('heading', { level: 1, name: text['abandoned.title'] }),
  ).toBeVisible();
  await expect(page.getByText('#C-1001')).toBeVisible();
  await expect(page.getByText(text['abandoned.recovery.notSent'])).toBeVisible();
  await expectNoAccessibilityViolations(page, testInfo);
  await page
    .getByRole('button', {
      name: matchMessage(text['abandoned.sendLabel'], { checkout: '#C-1001' }),
    })
    .click();
  await expect(page.getByText(text['abandoned.toast.sent'], { exact: true })).toBeVisible();
  await expect(page.getByText(text['abandoned.recovery.sent'])).toBeVisible();

  // The worker's email carries the cart's link; it brings the cart back, and it is ordered.
  const reminder = await waitForEmail(email, { timeoutMs: 30_000 });
  expect(reminder.subject).toMatch(/^Your cart at .+ is waiting$/u);
  const token = /\/cart\/recover\/([\w-]{43})/u.exec(reminder.html)?.[1] ?? '';
  expect(reminder.html).toContain(`/cart/unsubscribe/${token}`);
  const restored = await page.request.post(
    `${API_URL}/checkout/v1/stores/${storeId}/cart/recover`,
    // eslint-disable-next-line id-denylist -- Playwright's request option name.
    { headers: buildShopperHeaders(), data: { token } },
  );
  const { cartToken: restoredToken } = (await restored.json()) as { cartToken: string };
  const number = await placeCartOrder(page, storeId, restoredToken, {
    firstName: 'Rana',
    paymentMethod: 'cod',
    email,
  });
  await page.reload();
  await expect(
    page.getByText(matchMessage(text['abandoned.recovery.recovered'], { number: String(number) })),
  ).toBeVisible();

  // The recovery settings: off, then saved.
  await page.getByRole('button', { name: text['abandoned.settings'] }).click();
  const dialog = page.getByRole('dialog');
  await dialog.getByRole('switch', { name: text['abandoned.dialog.enabled'] }).click();
  await expectNoAccessibilityViolations(page, testInfo);
  await dialog.getByRole('button', { name: text['abandoned.dialog.save'] }).click();
  await expect(page.getByText(text['abandoned.toast.saved'], { exact: true })).toBeVisible();
});
