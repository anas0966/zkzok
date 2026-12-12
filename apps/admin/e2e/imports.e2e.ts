/**
 * The product import across the matrix, against the real API and worker (P2-10, screen 66):
 * an owner uploads a Shopify export, checks the matched columns, reviews what will happen,
 * imports, follows the job to its end, and finds the products in the list, with no
 * accessibility violations along the way.
 */
import { expect, test } from '@playwright/test';
import { createTranslator } from '@zkzok/i18n';
import { expectNoAccessibilityViolations, readTestMatrix } from '@zkzok/testing';
import { ADMIN_URL, TEXT, matchMessage, signInAsNewUser } from './session.ts';

/** A Shopify export: a shirt in two sizes, a mug, and a row with no title (skipped). */
const SHOPIFY_CSV = [
  'Handle,Title,Body (HTML),Vendor,Option1 Name,Option1 Value,Variant SKU,Variant Price,Variant Inventory Qty',
  'linen-shirt,Imported Linen Shirt,<p>Light.</p>,Olive,Size,M,ILS-M,49.00,4',
  'linen-shirt,,,,Size,L,ILS-L,49.00,2',
  'clay-mug,Imported Clay Mug,,Olive,Title,Default Title,ICM-1,12.50,9',
  'no-title,,,,Title,Default Title,INT-1,5.00,1',
].join('\n');

test('an owner imports products from a Shopify export', async ({ page }, testInfo) => {
  test.setTimeout(120_000);
  const { locale } = readTestMatrix(testInfo.project.name);
  const text = TEXT[locale];
  const translate = createTranslator(locale, text, { isolateArguments: false });
  await signInAsNewUser(page);
  await page.goto(`${ADMIN_URL}/products`);
  await page.getByRole('link', { name: text['admin.products.import'] }).click();
  await expect(
    page.getByRole('heading', { name: text['admin.import.title'], level: 1 }),
  ).toBeVisible();
  await expectNoAccessibilityViolations(page, testInfo);

  // Upload: the file goes to storage, then the API reads its columns.
  await page.getByLabel(text['admin.import.upload.choose'], { exact: true }).setInputFiles({
    name: 'products_export.csv',
    mimeType: 'text/csv',
    buffer: Buffer.from(SHOPIFY_CSV),
  });
  await expect(page).toHaveURL(/\/products\/import\?id=[0-9a-f-]{36}/u);
  const mapping = page.getByRole('region', { name: text['admin.import.map.title'] });
  await expect(mapping.getByRole('row')).toHaveCount(10);
  await expect(
    page.getByText(matchMessage(text['admin.import.map.summary'], { matched: '9', total: '9' })),
  ).toBeVisible();
  await expectNoAccessibilityViolations(page, testInfo);
  await page.getByRole('button', { name: text['admin.import.summary.continue'] }).click();

  // Review: two products to create, the untitled row skipped.
  await expect(
    page.getByRole('heading', { name: text['admin.import.review.title'], level: 3 }),
  ).toBeVisible();
  await expect(page.getByText(text['admin.import.issue.missing_title'])).toBeVisible();
  await expectNoAccessibilityViolations(page, testInfo);
  await page
    .getByRole('button', { name: translate('admin.import.summary.import', { count: 2 }) })
    .click();

  // The job runs in the worker; the screen follows it to the result.
  await expect(page.getByRole('heading', { name: text['admin.import.done.title'] })).toBeVisible({
    timeout: 60_000,
  });
  await expectNoAccessibilityViolations(page, testInfo);
  await page.getByRole('link', { name: text['admin.import.done.products'] }).click();
  await expect(page.getByRole('link', { name: 'Imported Linen Shirt' }).first()).toBeVisible();
  await expect(page.getByRole('link', { name: 'Imported Clay Mug' }).first()).toBeVisible();
});
