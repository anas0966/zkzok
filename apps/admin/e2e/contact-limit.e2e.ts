// The "hide customer contact" limit end to end (docs/tasks/P4-11-sales-permissions-audit.md):
// the owner invites an accountant to a selling store; they join from the emailed link and open
// an order, whose phone and email they see masked while the owner sees them whole. In both
// languages, on a phone and a computer.
import { expect, test } from '@playwright/test';
import { expectNoAccessibilityViolations, readTestMatrix, waitForEmail } from '@zkzok/testing';
import {
  ADMIN_URL,
  TEXT,
  createTestEmail,
  requestGraphqlAsPage,
  useOwnClientAddress,
} from './session.ts';
import { findOrderLink, openStoreWithOrder } from './shop-orders.ts';

test('an accountant sees a customer’s phone and email masked, the owner whole', async ({
  page,
  browser,
}, testInfo) => {
  const { locale } = readTestMatrix(testInfo.project.name);
  const text = TEXT[locale];
  const { storeId, number } = await openStoreWithOrder(page);

  // The owner sees the order's contact whole.
  await page.goto(`${ADMIN_URL}/s/${storeId}/orders`);
  await findOrderLink(page, number).click();
  await expect(page.getByText('shopper@example.com')).toBeVisible();

  // The owner invites an accountant to the store (screen 10's operation).
  const { myAccounts } = (await requestGraphqlAsPage(page, '{ myAccounts { id } }', {})) as {
    myAccounts: { id: string }[];
  };
  const accountId = myAccounts[0]?.id ?? '';
  const { accountRoles } = (await requestGraphqlAsPage(
    page,
    'query ($id: ID!) { accountRoles(accountId: $id) { roles { id template } } }',
    { id: accountId },
  )) as { accountRoles: { roles: { id: string; template: string | null }[] } };
  const roleId = accountRoles.roles.find((role) => role.template === 'accountant')?.id ?? '';
  const invitee = createTestEmail();
  await requestGraphqlAsPage(
    page,
    'mutation ($id: ID!, $input: InviteTeamMemberInput!) { inviteTeamMember(accountId: $id, input: $input) { id } }',
    {
      id: accountId,
      input: {
        email: invitee,
        stores: [{ storeId, roleId }],
        twoFactorRequired: false,
        expiresInDays: 7,
      },
    },
  );

  // They join from the email in another browser, and open the same order.
  const message = await waitForEmail(invitee);
  const link = /http\S+\/invite\/[\w-]+/u.exec(message.text)?.[0] ?? '';
  const { locale: browserLocale, colorScheme, viewport } = testInfo.project.use;
  const other = await browser.newContext({
    ...(browserLocale ? { locale: browserLocale } : {}),
    ...(colorScheme ? { colorScheme } : {}),
    ...(viewport ? { viewport } : {}),
  });
  const accountant = await other.newPage();
  await useOwnClientAddress(accountant);
  await accountant.goto(link);
  await accountant.getByLabel(text['admin.invite.yourName']).fill('E2E Accountant');
  await accountant.getByLabel(text['admin.invite.createPassword']).fill('accountant pass 7');
  await accountant.getByRole('button', { name: text['admin.invite.accept'] }).click();
  await expect(accountant.getByRole('heading', { name: text['admin.home.title'] })).toBeVisible();
  await accountant.goto(`${ADMIN_URL}/s/${storeId}/orders`);
  await findOrderLink(accountant, number).click();
  await expect(accountant.getByText('s•••@example.com')).toBeVisible();
  await expect(accountant.getByText(/\+962•••••\d{4}/u).first()).toBeVisible();
  await expect(accountant.getByText('shopper@example.com')).toHaveCount(0);
  await expectNoAccessibilityViolations(accountant, testInfo);
  await other.close();
});
