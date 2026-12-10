/**
 * Products across the matrix, against the real API and storage (P2-04, screens 15, 143, 18,
 * 217, 218): an owner adds a product with two variants and an image uploaded straight to
 * storage, finds it in the list, searches without results, and archives it.
 */
import { expect, test, type Page } from '@playwright/test';
import { expectNoAccessibilityViolations, readTestMatrix } from '@zkzok/testing';
import { ADMIN_URL, TEXT, signInAsNewUser } from './session.ts';

/** A 1×1 PNG, enough for the server to check type and size. */
const PIXEL_PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
  'base64',
);

/**
 * Matches a message with its placeholders filled. The admin wraps each value in bidi
 * isolation marks, so a value may have invisible characters around it.
 *
 * @param message - The catalog message.
 * @param values - Placeholder values.
 * @returns A pattern for the shown text.
 */
function matchMessage(message: string, values: Record<string, string>): RegExp {
  const escape = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/gu, '\\$&');
  const pattern = message
    .split(/(\{\w+\})/u)
    .map((part) => {
      const name = /^\{(\w+)\}$/u.exec(part)?.[1];
      return name ? `\\W*${escape(values[name] ?? '')}\\W*` : escape(part);
    })
    .join('');
  return new RegExp(`^${pattern}$`, 'u');
}

/**
 * Adds an option with its values in the variants card.
 *
 * @param page - The editor.
 * @param text - The catalog.
 * @param name - The option's name.
 * @param values - Its values, typed one by one.
 */
async function addOption(
  page: Page,
  text: (typeof TEXT)['en'],
  name: string,
  values: readonly string[],
): Promise<void> {
  await page.getByRole('button', { name: text['admin.productEditor.variants.addOption'] }).click();
  await page.getByLabel(text['admin.productEditor.variants.optionName']).last().fill(name);
  const valuesInput = page
    .getByRole('textbox', { name: text['admin.productEditor.variants.optionValues'] })
    .last();
  for (const value of values) {
    await valuesInput.fill(value);
    await valuesInput.press('Enter');
  }
}

test('an owner adds a product with variants and an image, finds it, and archives it', async ({
  page,
}, testInfo) => {
  const { locale } = readTestMatrix(testInfo.project.name);
  const text = TEXT[locale];
  await signInAsNewUser(page);

  // The legacy address opens the current store's products: an empty catalog.
  await page.goto(`${ADMIN_URL}/products`);
  await expect(
    page.getByRole('heading', { name: text['admin.products.title'], level: 1 }),
  ).toBeVisible();
  await expect(
    page.getByRole('heading', { name: text['admin.products.empty.title'] }),
  ).toBeVisible();
  await expectNoAccessibilityViolations(page, testInfo);

  await page.getByRole('link', { name: text['admin.products.add'] }).first().click();
  await expect(
    page.getByRole('heading', { name: text['admin.productEditor.newTitle'], level: 1 }),
  ).toBeVisible();
  const title = locale === 'ar' ? 'قميص كتان' : 'Linen Shirt';
  await page.getByLabel(text['admin.productEditor.title'], { exact: true }).fill(title);
  await page
    .getByRole('textbox', { name: text['admin.productEditor.description.label'], exact: true })
    .fill('Soft linen');

  // Upload straight to storage; the server checks the file and the image appears.
  await page
    .locator('input[type="file"]')
    .setInputFiles({ name: 'shirt.png', mimeType: 'image/png', buffer: PIXEL_PNG });
  const alt = page.getByLabel(
    matchMessage(text['admin.productEditor.media.alt'], { position: '1' }),
  );
  await expect(alt).toBeVisible({ timeout: 15_000 });
  await alt.fill('Front');

  await page.getByLabel(text['admin.productEditor.pricing.price'], { exact: true }).fill('25');
  await addOption(page, text, locale === 'ar' ? 'المقاس' : 'Size', ['S', 'M']);
  const sku = `E2E-${String(Date.now()).slice(-8)}`;
  await page
    .getByLabel(matchMessage(text['admin.productEditor.variants.skuOf'], { name: 'S' }))
    .fill(`${sku}-S`);
  await page
    .getByLabel(matchMessage(text['admin.productEditor.variants.priceOf'], { name: 'M' }))
    .fill('27.5');
  await expectNoAccessibilityViolations(page, testInfo);

  await page.getByRole('button', { name: text['common.save'] }).click();
  await expect(page.getByText(text['admin.productEditor.saved']).first()).toBeVisible();
  await expect(page).toHaveURL(/\/products\/[0-9a-f-]{36}$/u);
  await expect(page.getByRole('heading', { name: title, level: 1 })).toBeVisible();
  await expect(page.getByRole('img', { name: 'Front' })).toBeVisible();

  // The list shows it with its price range; a search without results says so.
  await page.getByRole('link', { name: text['admin.products.title'] }).first().click();
  await expect(
    page
      .getByRole('link', { name: new RegExp(title, 'u') })
      .filter({ visible: true })
      .first(),
  ).toBeVisible();
  await expect(
    page
      .getByText(/25\.000/u)
      .filter({ visible: true })
      .first(),
  ).toBeVisible();
  await expectNoAccessibilityViolations(page, testInfo);
  await page
    .getByRole('searchbox', { name: text['admin.products.searchLabel'] })
    .fill('no such thing');
  await expect(
    page.getByRole('heading', {
      name: matchMessage(text['admin.products.noResults.titleQuery'], { query: 'no such thing' }),
    }),
  ).toBeVisible();
  await page.getByRole('button', { name: text['admin.products.noResults.clear'] }).click();

  // Archive it from the editor's menu; the Archived tab then holds it.
  await page
    .getByRole('link', { name: new RegExp(title, 'u') })
    .first()
    .click();
  await page.getByRole('button', { name: text['admin.productEditor.moreActions'] }).click();
  await page.getByRole('menuitem', { name: text['admin.productEditor.archive'] }).click();
  await expect(page.getByText(text['admin.products.status.archived']).first()).toBeVisible();
  await page.goto(`${page.url().replace(/\/products\/.*$/u, '/products')}?tab=archived`);
  await expect(
    page
      .getByRole('link', { name: new RegExp(title, 'u') })
      .filter({ visible: true })
      .first(),
  ).toBeVisible();
});
