/**
 * Inventory across the matrix, against the real API (P2-07, screens 11, 87, 44, 88): an owner
 * adds a shared warehouse and links their store, adds a location of the store's own, moves
 * stock between them and receives it, with no accessibility violations.
 */
import { expect, test } from '@playwright/test';
import { expectNoAccessibilityViolations, readTestMatrix } from '@zkzok/testing';
import { ADMIN_URL, TEXT, matchMessage, requestGraphqlAsPage, signInAsNewUser } from './session.ts';

test('an owner sets up locations and moves stock between them', async ({ page }, testInfo) => {
  const { locale } = readTestMatrix(testInfo.project.name);
  const text = TEXT[locale];
  await signInAsNewUser(page);
  await page.goto(`${ADMIN_URL}/products`);
  await expect(page).toHaveURL(/\/s\/[0-9a-f-]{36}\/products/u);
  const storeId = /\/s\/([0-9a-f-]{36})\//u.exec(page.url())?.[1] ?? '';
  const created = await requestGraphqlAsPage(
    page,
    'mutation ($storeId: ID!, $input: ProductInput!) { createProduct(storeId: $storeId, input: $input) { variants { id } } }',
    { storeId, input: { title: 'Linen Shirt', variants: [{ sku: 'LS-1', priceMinor: 25_000 }] } },
  );
  const variantId = (created['createProduct'] as { variants: { id: string }[] }).variants[0]?.id;

  // Screen 11: no warehouse yet; add one, which opens its page (87).
  await page.goto(`${ADMIN_URL}/warehouses`);
  await expect(
    page.getByRole('heading', { name: text['admin.inventory.empty.title'] }),
  ).toBeVisible();
  await expectNoAccessibilityViolations(page, testInfo);
  await page.getByRole('button', { name: text['admin.inventory.warehouses.add'] }).click();
  const add = page.getByRole('dialog', { name: text['admin.inventory.location.addTitle'] });
  await add
    .getByLabel(text['admin.inventory.location.name'], { exact: true })
    .fill('Amman Central');
  await add.getByLabel(text['admin.inventory.location.capacity'], { exact: true }).fill('1000');
  await add.getByRole('button', { name: text['admin.inventory.location.save'] }).click();
  await expect(page.getByRole('heading', { name: 'Amman Central', level: 1 })).toBeVisible();
  await page.getByRole('button', { name: text['admin.inventory.linked.link'] }).click();
  const link = page.getByRole('dialog', { name: text['admin.inventory.linked.dialogTitle'] });
  await link.getByRole('button', { name: text['admin.inventory.linked.confirm'] }).click();
  await expect(page.getByText(text['admin.inventory.linked.linked']).first()).toBeVisible();
  await expectNoAccessibilityViolations(page, testInfo);
  const warehouseId = /\/warehouses\/([0-9a-f-]{36})$/u.exec(page.url())?.[1] ?? '';

  // Screen 44: the store's settings open its locations; add a shop of its own.
  await page.goto(`${ADMIN_URL}/s/${storeId}/settings`);
  await expect(page).toHaveURL(/\/settings\/locations$/u);
  await expect(page.getByText('Amman Central')).toBeVisible();
  await page.getByRole('button', { name: text['admin.inventory.storeLocations.add'] }).click();
  const own = page.getByRole('dialog', { name: text['admin.inventory.location.addOwnTitle'] });
  await own.getByLabel(text['admin.inventory.location.name'], { exact: true }).fill('Abdoun');
  await own.getByRole('button', { name: text['admin.inventory.location.save'] }).click();
  await expect(page.getByText('Abdoun', { exact: true })).toBeVisible();
  await expectNoAccessibilityViolations(page, testInfo);

  // Stock arrives at the warehouse (its screen comes with P2-08).
  await requestGraphqlAsPage(
    page,
    'mutation ($storeId: ID!, $input: InventoryAdjustmentInput!) { adjustInventory(storeId: $storeId, input: $input) { onHand } }',
    { storeId, input: { locationId: warehouseId, variantId, delta: 40, reason: 'received' } },
  );

  // Screen 88: move 10 to the shop, then receive it from the list.
  await page.goto(`${ADMIN_URL}/warehouses/transfers/new`);
  await page
    .getByRole('combobox', { name: text['admin.inventory.transfer.from'], exact: true })
    .click();
  await page.getByRole('option', { name: 'Amman Central' }).click();
  await page
    .getByRole('combobox', { name: text['admin.inventory.transfer.to'], exact: true })
    .click();
  await page.getByRole('option', { name: 'Abdoun' }).click();
  const quantity = page.getByLabel(
    matchMessage(text['admin.inventory.transfer.quantityOf'], { name: 'Linen Shirt' }),
  );
  await quantity.fill('10');
  await expectNoAccessibilityViolations(page, testInfo);
  await page.getByRole('button', { name: text['admin.inventory.transfer.create'] }).click();
  await expect(page.getByText(text['admin.inventory.transfer.created']).first()).toBeVisible();
  await expect(page).toHaveURL(/\/warehouses\/transfers$/u);
  const row = page.getByRole('row', { name: /T-1001/u });
  await expect(row.getByText(text['admin.inventory.status.in_transit'])).toBeVisible();
  await row
    .getByRole('button', {
      name: matchMessage(text['admin.inventory.transfers.actions'], { number: '1001' }),
    })
    .click();
  await page.getByRole('menuitem', { name: text['admin.inventory.transfers.receive'] }).click();
  await expect(row.getByText(text['admin.inventory.status.received'])).toBeVisible();
  await expectNoAccessibilityViolations(page, testInfo);

  const accountId = (
    (await requestGraphqlAsPage(page, '{ myAccounts { id } }', {}))['myAccounts'] as {
      id: string;
    }[]
  )[0]?.id;
  const stock = await requestGraphqlAsPage(
    page,
    'query ($accountId: ID!) { locations(accountId: $accountId) { name onHand incoming } }',
    { accountId },
  );
  expect(stock['locations']).toEqual([
    { name: 'Abdoun', onHand: 10, incoming: 0 },
    { name: 'Amman Central', onHand: 30, incoming: 0 },
  ]);

  // On a phone the warehouses page stacks without scrolling sideways.
  await page.setViewportSize({ width: 375, height: 812 });
  await page.goto(`${ADMIN_URL}/warehouses`);
  await expect(
    page.getByRole('list', { name: text['admin.inventory.warehouses.list'] }),
  ).toBeVisible();
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= document.documentElement.clientWidth,
    ),
  ).toBe(true);
});
