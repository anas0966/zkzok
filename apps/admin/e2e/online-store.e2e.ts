/**
 * The online store's themes across the matrix (P3-06a, screens 93 and 19): an owner opens the
 * themes screen, changes the announcement in the editor, sees it in the store's frame after
 * saving (the draft, ADR-0022), publishes it, and finds it in the live store. The store's
 * local host is registered for the Worker, as the domains task (P3-08) will do.
 */
import { execFileSync } from 'node:child_process';
import { expect, test } from '@playwright/test';
import { expectNoAccessibilityViolations, readTestMatrix } from '@zkzok/testing';
import { ADMIN_URL, TEXT, requestGraphqlAsPage, signInAsNewUser } from './session.ts';

test('an owner edits, previews and publishes the theme', async ({ page, browser }, testInfo) => {
  const { locale } = readTestMatrix(testInfo.project.name);
  const text = TEXT[locale];
  await signInAsNewUser(page);
  await page.goto(`${ADMIN_URL}/products`);
  await expect(page).toHaveURL(/\/s\/[0-9a-f-]{36}\//u);
  const storeId = /\/s\/([0-9a-f-]{36})\//u.exec(page.url())?.[1] ?? '';
  const { store } = (await requestGraphqlAsPage(
    page,
    'query ($id: ID!) { store(id: $id) { subdomain storefrontUrl } }',
    { id: storeId },
  )) as { store: { subdomain: string; storefrontUrl: string } };
  execFileSync(
    'pnpm',
    ['--filter', '@zkzok/storefront', 'host:add', `${store.subdomain}.localhost`, storeId],
    { stdio: 'ignore' },
  );

  // The themes screen (93): the default theme, not published yet.
  await page.goto(`${ADMIN_URL}/s/${storeId}/online-store`);
  await expect(
    page.getByRole('heading', { level: 1, name: text['onlineStore.title'] }),
  ).toBeVisible();
  await expect(page.getByText(text['onlineStore.themes.notPublished'])).toBeVisible();
  await expectNoAccessibilityViolations(page, testInfo);

  // The editor (19): the announcement, saved, shows in the store's frame.
  await page.getByRole('link', { name: text['onlineStore.themes.customize'] }).click();
  await expect(page).toHaveURL(/\/online-store\/themes\/editor$/u);
  await page
    .getByRole('navigation', { name: text['onlineStore.editor.sections'] })
    .getByRole('button', { name: text['onlineStore.editor.section.announcement'] })
    .click();
  const announcement = locale === 'ar' ? 'توصيل مجاني هذا الأسبوع' : 'Free delivery this week';
  // The editing language starts as the store's own (Arabic); English stores the English text.
  if (locale === 'en') {
    await page
      .getByRole('radiogroup', { name: text['onlineStore.editor.language'] })
      .getByRole('radio', { name: 'English' })
      .click();
  }
  await page.getByLabel(text['onlineStore.editor.field.text'], { exact: true }).fill(announcement);
  await expect(page.getByText(text['onlineStore.editor.unsaved']).first()).toBeVisible();
  await page.getByRole('button', { name: text['onlineStore.editor.save'], exact: true }).click();
  // The frame follows the editing language: the English page for English.
  const frame = page.frameLocator('iframe');
  const previewPath = locale === 'en' ? '/en/' : '/';
  await expect(frame.locator('.announcement')).toHaveText(announcement);
  await expect(frame.locator('.preview-banner')).toBeVisible();
  await expectNoAccessibilityViolations(page, testInfo);

  // Published, it is the store's for everyone.
  await page.getByRole('button', { name: text['onlineStore.editor.publish'], exact: true }).click();
  await expect(
    page.getByText(text['onlineStore.editor.published'].replace('{version}', '1')).first(),
  ).toBeVisible();
  const shopper = await browser.newPage();
  await shopper.goto(`${store.storefrontUrl}${previewPath}`);
  await expect(shopper.locator('.announcement')).toHaveText(announcement);
  await expect(shopper.locator('.preview-banner')).toHaveCount(0);
  await shopper.close();
});
