// The business verification against the real API (docs/tasks/P5-03-business-verification.md,
// P5-03b): an owner opens it from the payments screen, walks the five steps, verifies an
// owner's identity on the simulator's page, uploads the documents and the bank letter, adds
// the bank account and submits; the reviewer rejects a document, and its new copy sends the
// verification back to review.
import { expect, test, type Page } from '@playwright/test';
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
import { rejectVerificationDocumentAsReviewer } from './verification-review.ts';

/** A small PDF: its first bytes are what the API checks. */
const PDF = {
  name: 'document.pdf',
  mimeType: 'application/pdf',
  buffer: Buffer.from('%PDF-1.7\n%e2e\n'),
};

/**
 * Uploads a document in its row and waits for its confirmation.
 *
 * @param page - The page.
 * @param text - The admin's texts.
 * @param kind - The document's kind.
 * @returns Resolves once it shows as uploaded (its replacement is offered).
 */
async function uploadDocument(
  page: Page,
  text: (typeof TEXT)['en'],
  kind: 'commercialRegistration' | 'addressProof' | 'articles' | 'bankLetter',
): Promise<void> {
  const name = text[`verification.document.${kind}`];
  await page
    .getByLabel(matchMessage(text['verification.document.upload'], { name }))
    .setInputFiles(PDF);
  await expect(page.getByLabel(`${text['verification.fix.replace']} ${name}`)).toBeAttached();
}

test('an owner verifies the business, and replaces a rejected document', async ({
  page,
}, testInfo) => {
  test.setTimeout(120_000);
  const { locale } = readTestMatrix(testInfo.project.name);
  const text = TEXT[locale];
  await signInAsNewUser(page);
  const storeId = await createFinishedStore(createPageGraphql(page));

  // From the payments screen (40) to the verification page (150).
  await page.goto(`${ADMIN_URL}/s/${storeId}/settings/payments`);
  await page.getByRole('link', { name: text['sales.verification.open'] }).click();
  await expect(
    page.getByRole('heading', { level: 1, name: text['verification.title'] }),
  ).toBeVisible();
  await expect(page.getByText(text['verification.alert.draft.title'])).toBeVisible();
  await expectNoAccessibilityViolations(page, testInfo);
  await page.getByRole('link', { name: text['verification.steps.start'] }).click();

  // 151: the business.
  await expect(
    page.getByRole('heading', { level: 1, name: text['verification.business.title'] }),
  ).toBeVisible();
  await page.getByLabel(text['verification.business.legalName']).fill('E2E Trading LLC');
  await page.getByLabel(text['verification.business.registrationNumber']).fill('200145873');
  await page.getByLabel(text['verification.business.incorporatedOn']).fill('2023-03-14');
  await page
    .getByLabel(text['verification.business.registeredAddress'])
    .fill('Rainbow St 12, Amman');
  await page.getByLabel(text['verification.business.industry']).fill('Fashion');
  await expectNoAccessibilityViolations(page, testInfo);
  await page.getByRole('button', { name: text['verification.wizard.continue'] }).click();

  // 152: an owner, verified on the identity simulator's page.
  await expect(
    page.getByRole('heading', {
      level: 1,
      name: matchMessage(text['verification.owners.title'], { store: 'E2E Store' }),
    }),
  ).toBeVisible();
  await page.getByRole('button', { name: text['verification.owners.add'] }).click();
  const dialog = page.getByRole('dialog', { name: text['verification.owners.dialog.add'] });
  await dialog.getByLabel(text['verification.owners.fullName']).fill('Rana Odeh');
  await dialog.getByLabel(text['verification.owners.percent']).fill('100');
  await dialog.getByRole('button', { name: text['verification.owners.save'] }).click();
  await expect(page.getByText('Rana Odeh')).toBeVisible();
  await page.getByRole('button', { name: text['verification.owners.verifyId'] }).click();
  await expect(
    page.getByRole('img', {
      name: matchMessage(text['verification.owners.phone.qr'], { name: 'Rana Odeh' }),
    }),
  ).toBeVisible();
  await expectNoAccessibilityViolations(page, testInfo);
  const link = await page
    .getByRole('link', { name: text['verification.owners.phone.open'] })
    .getAttribute('href');
  const phone = await page.context().newPage();
  await phone.goto(link ?? '');
  await phone.getByRole('button', { name: 'Approve identity' }).click();
  await expect(phone.getByRole('status')).toHaveText('Identity verified. You can close this page.');
  await phone.close();
  await page.getByRole('button', { name: text['verification.owners.phone.refresh'] }).click();
  await expect(page.getByText(text['verification.owners.identity.verified'])).toBeVisible();
  await page.getByRole('link', { name: text['verification.wizard.continue'] }).click();

  // 153: the documents.
  await expect(
    page.getByRole('heading', { level: 1, name: text['verification.documents.title'] }),
  ).toBeVisible();
  for (const kind of ['commercialRegistration', 'addressProof', 'articles'] as const) {
    await uploadDocument(page, text, kind);
  }
  await expectNoAccessibilityViolations(page, testInfo);
  await closeToasts(page);
  await page.getByRole('link', { name: text['verification.wizard.continue'] }).click();

  // 154: the bank account, in the legal name, and its letter.
  await expect(
    page.getByRole('heading', { level: 1, name: text['verification.bank.wizard.title'] }),
  ).toBeVisible();
  await page.getByRole('button', { name: text['verification.bank.add'] }).click();
  const bank = page.getByRole('dialog', { name: text['sales.payments.bank.dialog.title'] });
  await bank.getByLabel(text['sales.payments.bank.bankName']).fill('Arab Bank PLC');
  await bank.getByLabel(text['sales.payments.bank.accountHolder']).fill('E2E Trading LLC');
  await bank
    .getByLabel(text['sales.payments.bank.iban'])
    .fill('JO94 CBJO 0010 0000 0000 0131 0003 02');
  await bank.getByRole('button', { name: text['sales.payments.bank.save'] }).click();
  await expect(
    page.getByText(matchMessage(text['verification.bank.holder'], { name: 'E2E Trading LLC' })),
  ).toBeVisible();
  await uploadDocument(page, text, 'bankLetter');
  await expectNoAccessibilityViolations(page, testInfo);
  await closeToasts(page);
  await page.getByRole('link', { name: text['verification.wizard.continue'] }).click();

  // 155: the review, both confirmations, and the submission.
  await expect(
    page.getByRole('heading', { level: 1, name: text['verification.review.title'] }),
  ).toBeVisible();
  const submit = page.getByRole('button', { name: text['verification.review.submit'] });
  await expect(submit).toBeDisabled();
  await page
    .getByRole('checkbox', {
      name: matchMessage(text['verification.review.confirm'], { legalName: 'E2E Trading LLC' }),
    })
    .check();
  await page.getByRole('checkbox', { name: text['verification.review.terms'] }).check();
  await expectNoAccessibilityViolations(page, testInfo);
  await submit.click();

  // 156: in review.
  await expect(page.getByText(text['verification.alert.review.title'])).toBeVisible();
  await expect(page.locator('li[aria-current="step"]')).toContainText(
    text['verification.progress.review'],
  );
  await expectNoAccessibilityViolations(page, testInfo);

  // 157: the reviewer rejects the articles; a new copy sends it back to review.
  await rejectVerificationDocumentAsReviewer(storeId, 'articles', 'The text is blurry.');
  await page.reload();
  await expect(page.getByText(text['verification.alert.action.title'])).toBeVisible();
  await expect(
    page.getByText(
      matchMessage(text['verification.fix.rejected'], { reason: 'The text is blurry.' }),
    ),
  ).toBeVisible();
  await expectNoAccessibilityViolations(page, testInfo);
  await page
    .getByLabel(`${text['verification.fix.replace']} ${text['verification.document.articles']}`)
    .setInputFiles(PDF);
  await expect(page.getByText(text['verification.alert.review.title'])).toBeVisible();
});
