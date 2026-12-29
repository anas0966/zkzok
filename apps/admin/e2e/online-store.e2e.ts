/**
 * The online store's themes across the matrix (P3-06a, screens 93 and 19): an owner opens the
 * themes screen, changes the announcement in the editor, sees it in the store's frame after
 * saving (the draft, ADR-0022), publishes it, and finds it in the live store; and writes a
 * content page (P3-06b, screen 94), previews it hidden, then shows it; builds the header menu
 * (P3-06c); adds a redirect and a store password (P3-06d); and adds search synonyms that the
 * store's search then finds a product by (P5-11). The store's local host is
 * registered for the Worker, as the domains task (P3-08) will do.
 */
import { expect, test, type Page } from '@playwright/test';
import { expectNoAccessibilityViolations, readTestMatrix } from '@zkzok/testing';
import {
  ADMIN_URL,
  TEXT,
  isPhoneLayout,
  requestGraphqlAsPage,
  signInAsNewUser,
} from './session.ts';

/**
 * Escapes a text for a literal match inside a regular expression.
 *
 * @param text - The text.
 * @returns It with the expression's special characters escaped.
 */
function escapeRegexText(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/gu, '\\$&');
}

/**
 * Waits until the Worker serves an address, from a page of the browser (which, unlike Node,
 * sends `*.localhost` to this machine).
 *
 * @param page - Any page of the test's browser.
 * @param url - The address.
 * @returns The final address after any redirect.
 */
async function expectStorefrontServing(page: Page, url: string): Promise<string> {
  const probe = await page.context().newPage();
  let finalUrl = '';
  await expect
    .poll(async () => {
      const response = await probe.goto(url);
      finalUrl = probe.url();
      return response?.status();
    })
    .toBe(200);
  await probe.close();
  return finalUrl;
}

/**
 * Signs up a new owner with a store, and waits for the platform to give the Worker its host
 * (P3-08a: the worker sends a store's hosts once it is set up; no manual registration).
 *
 * @param page - The browser page.
 * @returns The store's id and its storefront address.
 */
async function openStoreWithStorefront(
  page: Page,
): Promise<{ storeId: string; storefrontUrl: string }> {
  await signInAsNewUser(page);
  await page.goto(`${ADMIN_URL}/products`);
  await expect(page).toHaveURL(/\/s\/[0-9a-f-]{36}\//u);
  const storeId = /\/s\/([0-9a-f-]{36})\//u.exec(page.url())?.[1] ?? '';
  const { store } = (await requestGraphqlAsPage(
    page,
    'query ($id: ID!) { store(id: $id) { storefrontUrl } }',
    { id: storeId },
  )) as { store: { storefrontUrl: string } };
  await expectStorefrontServing(page, store.storefrontUrl);
  return { storeId, storefrontUrl: store.storefrontUrl };
}

test('an owner edits, previews and publishes the theme', async ({ page, browser }, testInfo) => {
  const { locale } = readTestMatrix(testInfo.project.name);
  const text = TEXT[locale];
  const { storeId, storefrontUrl } = await openStoreWithStorefront(page);
  const store = { storefrontUrl };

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

test('an owner writes a page, previews it hidden, then shows it', async ({
  page,
  browser,
}, testInfo) => {
  const { locale } = readTestMatrix(testInfo.project.name);
  const text = TEXT[locale];
  const { storeId, storefrontUrl } = await openStoreWithStorefront(page);

  // The pages list (94), empty, then a new page saved hidden.
  await page.goto(`${ADMIN_URL}/s/${storeId}/online-store/pages`);
  await expect(page.getByText(text['onlineStore.pages.empty.title'])).toBeVisible();
  await expectNoAccessibilityViolations(page, testInfo);
  await page.getByRole('link', { name: text['onlineStore.pages.create'] }).first().click();
  await expect(page).toHaveURL(/\/online-store\/pages\/new$/u);
  // The store's own language (Arabic) needs the title, whatever the admin's language.
  await page
    .getByLabel(text['onlineStore.pageEditor.title'], { exact: true })
    .fill('دليل المقاسات');
  await page.getByLabel(text['admin.productEditor.seo.handle']).fill('size-guide');
  await page.getByLabel(text['onlineStore.pageEditor.visibility.visible']).click();
  await page.getByRole('button', { name: text['common.save'], exact: true }).click();
  await expect(page.getByText(text['onlineStore.pageEditor.saved']).first()).toBeVisible();
  await expect(page).toHaveURL(/\/online-store\/pages\/[0-9a-f-]{36}$/u);
  await expectNoAccessibilityViolations(page, testInfo);

  // Hidden: not found for shoppers, shown in a preview.
  const shopper = await browser.newPage();
  const hidden = await shopper.goto(`${storefrontUrl}/pages/size-guide`);
  expect(hidden?.status()).toBe(404);
  const previewOpened = page.waitForEvent('popup');
  await page.getByRole('button', { name: text['onlineStore.pageEditor.preview'] }).click();
  const preview = await previewOpened;
  await expect(preview.locator('h1')).toHaveText('دليل المقاسات');
  await expect(preview.locator('.preview-banner')).toBeVisible();
  await preview.close();

  // Shown from the list, it is the store's for everyone. A phone's list has no bulk
  // selection: the page is shown from its editor there.
  await page.goto(`${ADMIN_URL}/s/${storeId}/online-store/pages`);
  if (isPhoneLayout(page)) {
    await page.getByRole('link', { name: 'دليل المقاسات' }).click();
    await page.getByLabel(text['onlineStore.pageEditor.visibility.visible']).click();
    await page.getByRole('button', { name: text['common.save'], exact: true }).click();
    await expect(page.getByText(text['onlineStore.pageEditor.saved']).first()).toBeVisible();
    await page.goto(`${ADMIN_URL}/s/${storeId}/online-store/pages`);
  } else {
    await page.getByRole('checkbox', { name: text['onlineStore.pages.selectAll'] }).click();
    await page.getByRole('button', { name: text['onlineStore.pages.bulk.show'] }).click();
  }
  await expect(page.getByText(text['onlineStore.pages.state.visible'])).toBeVisible();
  const shown = await shopper.goto(`${storefrontUrl}/pages/size-guide`);
  expect(shown?.status()).toBe(200);
  await expect(shopper.locator('h1')).toHaveText('دليل المقاسات');
  await expect(shopper.locator('.preview-banner')).toHaveCount(0);
  await shopper.close();
});

test('an owner builds the header menu and finds it in the store', async ({
  page,
  browser,
}, testInfo) => {
  const { locale } = readTestMatrix(testInfo.project.name);
  const text = TEXT[locale];
  const { storeId, storefrontUrl } = await openStoreWithStorefront(page);
  await requestGraphqlAsPage(
    page,
    'mutation ($storeId: ID!) { createContentPage(storeId: $storeId, input: { title: { ar: "من نحن" }, handle: "about" }) { id } }',
    { storeId },
  );

  // The navigation screen (96), empty, then a header menu with a page and a child address.
  await page.goto(`${ADMIN_URL}/s/${storeId}/online-store/navigation`);
  await expect(page.getByText(text['onlineStore.menus.empty.title'])).toBeVisible();
  await expectNoAccessibilityViolations(page, testInfo);
  await page.getByRole('button', { name: text['onlineStore.menus.create'] }).first().click();
  await page.getByLabel(text['onlineStore.menus.name'], { exact: true }).fill('القائمة الرئيسية');
  await page.getByRole('combobox', { name: text['onlineStore.menus.placement.label'] }).click();
  await page
    .getByRole('option', { name: text['onlineStore.menus.placement.header'], exact: true })
    .click();

  await page.getByRole('button', { name: text['onlineStore.menus.addItem'] }).click();
  const first = page.getByRole('dialog');
  await first.getByLabel(text['onlineStore.menus.dialog.title'], { exact: true }).fill('عن المتجر');
  await first.getByRole('combobox', { name: text['onlineStore.menus.dialog.linkType'] }).click();
  await page
    .getByRole('option', { name: text['onlineStore.menus.link.page'], exact: true })
    .click();
  await first.getByRole('combobox', { name: text['onlineStore.menus.link.page'] }).click();
  await page.getByRole('option', { name: 'من نحن', exact: true }).click();
  await first.getByRole('button', { name: text['onlineStore.menus.dialog.done'] }).click();

  await page.getByRole('button', { name: text['onlineStore.menus.addItem'] }).click();
  const second = page.getByRole('dialog');
  await second.getByLabel(text['onlineStore.menus.dialog.title'], { exact: true }).fill('بحث');
  await second.getByRole('combobox', { name: text['onlineStore.menus.dialog.linkType'] }).click();
  await page.getByRole('option', { name: text['onlineStore.menus.link.url'], exact: true }).click();
  await second.getByLabel(text['onlineStore.menus.dialog.url']).fill('/search?q=linen');
  await second.getByRole('button', { name: text['onlineStore.menus.dialog.done'] }).click();
  // The name sits in bidirectional isolation marks inside the label.
  const [nestBefore = '', nestAfter = ''] = text['onlineStore.menus.item.nest'].split('{name}');
  await page
    .getByRole('button', {
      name: new RegExp(
        `^${escapeRegexText(nestBefore)}\\p{Cf}?بحث\\p{Cf}?${escapeRegexText(nestAfter)}$`,
        'u',
      ),
    })
    .click();
  await page.getByRole('button', { name: text['onlineStore.menus.save'], exact: true }).click();
  await expect(page.getByText(text['onlineStore.menus.saved']).first()).toBeVisible();
  await expectNoAccessibilityViolations(page, testInfo);

  // The store's header shows it at once, the child in its dropdown.
  const shopper = await browser.newPage();
  await shopper.goto(storefrontUrl);
  const desktopNav = shopper.locator('.header__nav');
  let nav = desktopNav;
  if (await desktopNav.isVisible()) {
    await expect(nav.locator('summary')).toHaveText('عن المتجر');
    await nav.locator('summary').click();
  } else {
    // On a phone the menu is in the drawer (227), its child nested under it.
    await shopper.locator('.drawer > summary').click();
    nav = shopper.locator('.drawer__panel nav');
  }
  await expect(nav.getByRole('link', { name: 'بحث' })).toHaveAttribute('href', '/search?q=linen');
  await expect(nav.getByRole('link', { name: 'عن المتجر' })).toHaveAttribute(
    'href',
    '/pages/about',
  );
  await shopper.close();
});

test('an owner adds a redirect and protects the store with a password', async ({
  page,
  browser,
}, testInfo) => {
  const { locale } = readTestMatrix(testInfo.project.name);
  const text = TEXT[locale];
  const { storeId, storefrontUrl } = await openStoreWithStorefront(page);

  // The redirects screen (97): an old path sent to the search page, followed by a shopper.
  await page.goto(`${ADMIN_URL}/s/${storeId}/online-store/redirects`);
  await expect(page.getByText(text['onlineStore.redirects.empty.title'])).toBeVisible();
  await expectNoAccessibilityViolations(page, testInfo);
  await page.getByRole('button', { name: text['onlineStore.redirects.create'] }).first().click();
  const dialog = page.getByRole('dialog');
  await dialog
    .getByLabel(text['onlineStore.redirects.dialog.from'], { exact: true })
    .fill('/shop/summer-sale');
  await dialog.getByLabel(text['onlineStore.redirects.dialog.to'], { exact: true }).fill('/search');
  await dialog.getByRole('button', { name: text['onlineStore.redirects.dialog.save'] }).click();
  await expect(page.getByText(text['onlineStore.redirects.created']).first()).toBeVisible();
  await expect(page.getByText('/shop/summer-sale').first()).toBeVisible();

  const shopper = await browser.newPage();
  await shopper.goto(`${storefrontUrl}/shop/summer-sale?utm=x`);
  await expect(shopper).toHaveURL(`${storefrontUrl}/search?utm=x`);
  await shopper.close();
  const { redirects } = (await requestGraphqlAsPage(
    page,
    'query ($storeId: ID!) { redirects(storeId: $storeId) { items { visits } } }',
    { storeId },
  )) as { redirects: { items: { visits: number }[] } };
  expect(redirects.items).toEqual([{ visits: 1 }]);

  // The preferences screen (98): the store behind a password, then let in with it.
  await page.goto(`${ADMIN_URL}/s/${storeId}/online-store/preferences`);
  await page
    .getByRole('switch', { name: text['onlineStore.preferences.password.enabled'] })
    .click();
  await page
    .getByLabel(text['onlineStore.preferences.password.label'], { exact: true })
    .fill('opening-day');
  await expectNoAccessibilityViolations(page, testInfo);
  await page.getByRole('button', { name: text['common.save'], exact: true }).click();
  await expect(page.getByText(text['onlineStore.preferences.saved']).first()).toBeVisible();

  const visitor = await browser.newPage();
  await visitor.goto(`${storefrontUrl}/search`);
  const form = visitor.locator('form.password-form');
  await expect(form).toBeVisible();
  await expect(visitor.locator('.header__nav')).toHaveCount(0);
  await form.locator('input[name="password"]').fill('guess-again');
  await form.locator('button[type="submit"]').click();
  await expect(visitor.locator('.password-form__error')).toBeVisible();
  await visitor.locator('input[name="password"]').fill('opening-day');
  await visitor.locator('form.password-form button[type="submit"]').click();
  await expect(visitor).toHaveURL(`${storefrontUrl}/search`);
  await expect(visitor.locator('form.password-form')).toHaveCount(0);
  await visitor.close();
});

test('an owner adds synonyms, and the store finds a product by them', async ({
  page,
  browser,
}, testInfo) => {
  // The worker indexes in passes, then gives the store a new version, which the Worker reads
  // within 30 seconds (VERSION_CACHE_SECONDS): a search page may wait for both.
  test.setTimeout(150_000);
  const { locale } = readTestMatrix(testInfo.project.name);
  const text = TEXT[locale];
  const { storeId, storefrontUrl } = await openStoreWithStorefront(page);
  await requestGraphqlAsPage(
    page,
    'mutation ($storeId: ID!, $input: ProductInput!) { createProduct(storeId: $storeId, input: $input) { id } }',
    {
      storeId,
      input: {
        title: 'حذاء رياضي أبيض',
        status: 'active',
        variants: [{ priceMinor: 30_000, trackQuantity: false }],
      },
    },
  );

  // The store's search: Arabic spellings of one word find each other ("رياضى" with alef
  // maqsura, "الحذاء" with the article), and the index answers once it has the product.
  const shopper = await browser.newPage();
  const countFound = async (words: string) => {
    await shopper.goto(`${storefrontUrl}/search?q=${encodeURIComponent(words)}`);
    return shopper.locator('.card').count();
  };
  await expect.poll(() => countFound('الحذاء رياضى'), { timeout: 60_000 }).toBe(1);
  expect(await countFound('كوتشي')).toBe(0);

  // The search screen (97b): a group of words added in its dialog (97c), word by word.
  await page.goto(`${ADMIN_URL}/s/${storeId}/online-store/search`);
  await expect(page.getByText(text['onlineStore.synonyms.empty.title'])).toBeVisible();
  await expectNoAccessibilityViolations(page, testInfo);
  await page.getByRole('button', { name: text['onlineStore.synonyms.create'] }).first().click();
  const dialog = page.getByRole('dialog');
  const words = dialog.getByLabel(text['onlineStore.synonyms.dialog.words'], { exact: true });
  await words.fill('حذاء رياضي');
  await words.press('Enter');
  await words.fill('كوتشي');
  await words.press('Enter');
  await expectNoAccessibilityViolations(page, testInfo);
  await dialog.getByRole('button', { name: text['onlineStore.synonyms.dialog.save'] }).click();
  await expect(page.getByText(text['onlineStore.synonyms.created']).first()).toBeVisible();
  await expect(page.getByText('كوتشي').first()).toBeVisible();

  // The store's pages are built again once the index has the words: "كوتشي" finds the shoe.
  await expect.poll(() => countFound('كوتشي'), { timeout: 60_000 }).toBe(1);
  await expect(shopper.locator('.card__title')).toHaveText('حذاء رياضي أبيض');
  await shopper.close();
});

test('an owner adds a pixel; the store loads it only after the shopper accepts', async ({
  page,
  browser,
}, testInfo) => {
  const { locale } = readTestMatrix(testInfo.project.name);
  const text = TEXT[locale];
  const { storeId, storefrontUrl } = await openStoreWithStorefront(page);

  // The preferences screen (98): Google Analytics 4 with its ID, saved.
  await page.goto(`${ADMIN_URL}/s/${storeId}/online-store/preferences`);
  await page.getByRole('button', { name: text['onlineStore.preferences.trackers.add'] }).click();
  const dialog = page.getByRole('dialog');
  await dialog
    .getByLabel(text['onlineStore.preferences.trackers.id'], { exact: true })
    .fill('G-8XK2PQ4LMN');
  await dialog.getByRole('button', { name: text['onlineStore.preferences.trackers.save'] }).click();
  await expect(page.getByText('Google Analytics 4')).toBeVisible();
  await expectNoAccessibilityViolations(page, testInfo);
  await page.getByRole('button', { name: text['common.save'], exact: true }).click();
  await expect(page.getByText(text['onlineStore.preferences.saved']).first()).toBeVisible();

  // The store: the banner first, no request to Google until the shopper accepts.
  // Its own context: the accessibility check needs one.
  const shopperContext = await browser.newContext();
  const shopper = await shopperContext.newPage();
  const requested: string[] = [];
  await shopper.route('https://*.googletagmanager.com/**', async (route) => {
    requested.push(route.request().url());
    await route.fulfill({ contentType: 'text/javascript', body: '' });
  });
  await shopper.goto(storefrontUrl);
  const banner = shopper.locator('.consent');
  await expect(banner).toBeVisible();
  await expectNoAccessibilityViolations(shopper, testInfo);
  await banner.locator('[data-consent="reject"]').click();
  await expect(banner).toBeHidden();
  await shopper.reload();
  await expect(banner).toBeHidden();
  expect(requested).toEqual([]);

  await shopper.locator('[data-consent-open]').click();
  await expect(banner).toBeVisible();
  await banner.locator('[data-consent="accept"]').click();
  await expect
    .poll(() => requested)
    .toEqual(['https://www.googletagmanager.com/gtag/js?id=G-8XK2PQ4LMN']);
  await shopperContext.close();
});

test('a store page comes from the edge cache until the merchant changes something', async ({
  page,
  browser,
}) => {
  const { storeId, storefrontUrl } = await openStoreWithStorefront(page);
  const shopper = await browser.newPage();
  // The first visit renders and keeps the page; the next ones read it (P3-07, ADR-0025).
  await shopper.goto(storefrontUrl);
  await expect.poll(async () => (await shopper.reload())?.headers()['x-store-cache']).toBe('hit');

  // A change in the admin gives the store a new version: the next visit renders afresh.
  await requestGraphqlAsPage(
    page,
    'mutation ($storeId: ID!) { saveStorePreferences(storeId: $storeId, input: { homeTitle: { ar: "عنوان جديد", en: "A new title" } }) { autoRedirect } }',
    { storeId },
  );
  await expect
    .poll(async () => {
      await shopper.reload();
      return shopper.title();
    })
    .toMatch(/^(عنوان جديد|A new title)$/u);
  await shopper.close();
});

test('an owner connects a domain on screen 46 and makes it the store’s address', async ({
  page,
}, testInfo) => {
  const { locale } = readTestMatrix(testInfo.project.name);
  const text = TEXT[locale];
  const { storeId, storefrontUrl } = await openStoreWithStorefront(page);
  // Local DNS answers *.localhost (DOMAIN_DNS=local), so the domain connects at once.
  const hostname = `www.own-${storeId.slice(-8)}.localhost`;

  await page.goto(`${ADMIN_URL}/s/${storeId}/settings/domains`);
  await expect(
    page.getByRole('heading', { level: 1, name: text['admin.domains.title'] }),
  ).toBeVisible();
  await expectNoAccessibilityViolations(page, testInfo);
  await page.getByRole('button', { name: text['admin.domains.connect'] }).click();
  const dialog = page.getByRole('dialog');
  await dialog.getByLabel(text['admin.domains.dialog.hostname'], { exact: true }).fill(hostname);
  await dialog.getByRole('button', { name: text['admin.domains.dialog.submit'] }).click();
  const row = page.getByRole('row').filter({ hasText: hostname });
  await expect(row).toContainText(text['admin.domains.type.redirects']);
  // The name sits in bidirectional isolation marks inside the label.
  const [actionsBefore = '', actionsAfter = ''] = text['admin.domains.actions'].split('{name}');
  await page
    .getByRole('button', {
      name: new RegExp(
        `^${escapeRegexText(actionsBefore)}\\p{Cf}?${escapeRegexText(hostname)}\\p{Cf}?${escapeRegexText(actionsAfter)}$`,
        'u',
      ),
    })
    .click();
  await page.getByRole('menuitem', { name: text['admin.domains.makePrimary'] }).click();
  await expect(row).toContainText(text['admin.domains.type.primary']);
  // Sender email authentication follows the primary domain (P4-02c); local DNS answers its
  // three records, so it is verified at once.
  const sender = page.locator('#sender-email');
  await expect(sender.getByText(text['admin.domains.sender.title'])).toBeVisible();
  await expect(sender.getByText(text['admin.domains.sender.state.found'])).toHaveCount(4);
  await expectNoAccessibilityViolations(page, testInfo);

  // The store answers on the domain, and its free address leads there.
  const domainUrl = `${new URL(storefrontUrl).protocol}//${hostname}:${new URL(storefrontUrl).port}`;
  await expectStorefrontServing(page, domainUrl);
  expect(await expectStorefrontServing(page, `${storefrontUrl}/search`)).toBe(
    `${domainUrl}/search`,
  );
});
