// The platform site's sales forms (P5-13, 206 and 196) as visitors use them: a contact
// request posted by the browser lands on the thanks page and reaches the sales team's inbox
// with the sender's words; a request the server refuses comes back to its form with the
// reason shown. Each test acts from its own client address, so the limit stays per visitor.
import { randomInt } from 'node:crypto';
import { expect, test } from '@playwright/test';
import { expectNoAccessibilityViolations, readTestMatrix, waitForEmail } from '@zkzok/testing';
import ar from '../messages/ar.json' with { type: 'json' };
import en from '../messages/en.json' with { type: 'json' };

const SITE_URL = 'http://127.0.0.1:4350';
const API_URL = 'http://127.0.0.1:3000';
const SALES_EMAIL = 'sales@zkzok.local';
const TEXT = { ar, en } as const;

/**
 * Builds a client address of its own for a test.
 *
 * @returns An address in the private 10.x range.
 */
function buildClientAddress(): string {
  return `10.${String(randomInt(1, 255))}.${String(randomInt(1, 255))}.${String(randomInt(1, 255))}`;
}

/**
 * Waits for the sales team's email that names a sender.
 *
 * @param name - The sender's name, unique to the test.
 * @returns The email's text.
 */
async function waitForSalesEmail(name: string): Promise<string> {
  for (let attempt = 0; attempt < 20; attempt += 1) {
    const email = await waitForEmail(SALES_EMAIL);
    if (email.text.includes(name)) return email.text;
    await new Promise((resolve) => setTimeout(resolve, 500));
  }
  throw new Error(`No sales email names ${name}.`);
}

test('a contact request lands on the thanks page and reaches sales', async ({ page }, testInfo) => {
  const { locale } = readTestMatrix(testInfo.project.name);
  const text = TEXT[locale];
  await page.setExtraHTTPHeaders({ 'x-forwarded-for': buildClientAddress() });
  await page.goto(`${SITE_URL}${locale === 'ar' ? '' : '/en'}/contact/`);
  await expectNoAccessibilityViolations(page, testInfo);
  const name = `Lina ${String(randomInt(100_000, 999_999))}`;
  const form = page.getByRole('form', { name: text['site.sales.form'] });
  await form.getByLabel(text['site.sales.name']).fill(name);
  await form.getByLabel(text['site.sales.email']).fill('lina@oliveandco.example');
  await form.getByLabel(text['site.sales.topic']).selectOption('migration');
  await form.getByLabel(text['site.sales.monthlySales']).selectOption('from10k');
  await form.getByLabel(text['site.sales.message'], { exact: false }).fill('We sell on Instagram.');
  await form.getByRole('button', { name: text['site.sales.send'] }).click();
  await expect(page).toHaveURL(`${SITE_URL}${locale === 'ar' ? '' : '/en'}/contact/thanks/`);
  await expect(page.getByRole('heading', { level: 1 })).toHaveText(text['site.thanks.title']);
  const email = await waitForSalesEmail(name);
  expect(email).toContain('We sell on Instagram.');
  expect(email).toContain('Moving from another platform');
});

test('a refused request comes back to its form with the reason', async ({ page }, testInfo) => {
  const { locale } = readTestMatrix(testInfo.project.name);
  const text = TEXT[locale];
  const address = buildClientAddress();
  // A post the browser would not send (the fields are checked there too): the server refuses it.
  const refused = await page.request.post(`${API_URL}/site/v1/sales-requests`, {
    form: { kind: 'enterprise', locale, name: 'Ahmad', email: 'not-an-email', website: '' },
    headers: { 'x-forwarded-for': address },
    maxRedirects: 0,
  });
  expect(refused.status()).toBe(303);
  const back = refused.headers()['location'] ?? '';
  expect(back).toBe(
    `${SITE_URL}${locale === 'ar' ? '' : '/en'}/enterprise/?error=invalid#sales-form`,
  );
  await page.goto(back);
  await expect(page.getByRole('alert')).toHaveText(text['site.sales.error.invalid']);
  await expectNoAccessibilityViolations(page, testInfo);
});
