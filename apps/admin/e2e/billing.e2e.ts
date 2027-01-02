// Plan & billing (Figma 39 and 92) against the real API and the billing simulator
// (docs/tasks/P5-12-billing.md, part 2): a store in its trial saves a card on the gateway's
// page and comes back with it, moves to Basic with the server's preview, then schedules its
// cancellation and keeps the subscription after all, and finds each step under "Billing" in the
// activity log (P5-14). In both languages, on a phone and a computer.
import { expect, test } from '@playwright/test';
import {
  expectNoAccessibilityViolations,
  readTestMatrix,
  createFinishedStore,
} from '@zkzok/testing';
import {
  ADMIN_URL,
  TEXT,
  closeToasts,
  createPageGraphql,
  matchMessage,
  signInAsNewUser,
} from './session.ts';

test('an owner saves a card, changes plan and cancels then keeps the subscription', async ({
  page,
}, testInfo) => {
  const { locale } = readTestMatrix(testInfo.project.name);
  const text = TEXT[locale];
  await signInAsNewUser(page, { withStore: false });
  const storeId = await createFinishedStore(createPageGraphql(page));
  await page.goto(`${ADMIN_URL}/s/${storeId}/settings/billing`);
  await expect(
    page.getByRole('heading', { level: 1, name: text['admin.billing.title'] }),
  ).toBeVisible();
  await expect(page.getByText(text['admin.billing.status.trial'], { exact: true })).toBeVisible();
  await expect(page.getByText(text['admin.billing.card.none'])).toBeVisible();
  await expectNoAccessibilityViolations(page, testInfo);

  // The gateway's page (the simulator) saves a test card and returns to the billing page.
  await page.getByRole('button', { name: text['admin.billing.card.add'] }).click();
  await page.getByRole('button', { name: /•••• 4242/u }).click();
  await expect(page).toHaveURL(new RegExp(`/s/${storeId}/settings/billing$`, 'u'));
  await expect(
    page.getByText(matchMessage(text['admin.billing.saved'], { last4: '4242' })),
  ).toBeVisible();
  await expect(
    page.getByText(matchMessage(text['admin.billing.card.number'], { last4: '4242' })),
  ).toBeVisible();
  await closeToasts(page);

  // Moving to Basic in the trial costs nothing today.
  await page.getByRole('link', { name: text['admin.billing.changePlan'] }).click();
  await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
  const basic = text['admin.setup.plan.name.basic'];
  await page.getByRole('radio', { name: new RegExp(basic, 'u') }).click();
  await expect(
    page.getByText(matchMessage(text['admin.change.noExcess'], { plan: basic })),
  ).toBeVisible();
  await expect(page.getByText(text['admin.change.preview.dueToday'])).toBeVisible();
  await expectNoAccessibilityViolations(page, testInfo);
  await page
    .getByRole('button', { name: matchMessage(text['admin.change.submit'], { plan: basic }) })
    .click();
  await expect(page).toHaveURL(new RegExp(`/s/${storeId}/settings/billing$`, 'u'));
  await expect(page.getByRole('heading', { level: 2, name: basic })).toBeVisible();
  await closeToasts(page);

  // Cancelling waits for the period's end, and the owner can keep the subscription.
  await page.getByRole('link', { name: text['admin.billing.changePlan'] }).click();
  await page.getByRole('button', { name: text['admin.change.cancel.submit'] }).click();
  await expect(page).toHaveURL(new RegExp(`/s/${storeId}/settings/billing$`, 'u'));
  const keep = page.getByRole('button', { name: text['admin.billing.resume'] });
  await expect(keep).toBeVisible();
  await keep.click();
  await expect(keep).toBeHidden();

  // The activity log's "Billing" type gathers the subscription's lines (P5-14), the card
  // saved included, though it was written under the store's name.
  await page.goto(`${ADMIN_URL}/activity`);
  await page.getByRole('combobox', { name: text['admin.activity.filter.type'] }).click();
  await page.getByRole('option', { name: text['admin.activity.type.billing'] }).click();
  await expect(page.getByRole('row', { name: /4242/u })).toBeVisible();
  await expect(page.getByRole('row', { name: new RegExp(basic, 'u') }).first()).toBeVisible();
  await expectNoAccessibilityViolations(page, testInfo);
});
