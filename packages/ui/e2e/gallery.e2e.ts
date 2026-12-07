/**
 * Design-system gallery across the matrix (browser × language × theme): direction, theme,
 * accessibility, real on-screen RTL behaviour, and reference screenshots (Chromium only).
 */
import { expect, test, type Locator, type Page } from '@playwright/test';
import {
  expectDocumentDirection,
  expectNoAccessibilityViolations,
  readTestMatrix,
} from '@zkzok/testing';

/** Gallery sections, in page order; each gets a reference screenshot. */
const SECTIONS = ['buttons', 'forms', 'display', 'navigation'] as const;

/**
 * Opens the gallery in the language of the running project and waits for the fonts.
 *
 * @param page - The page under test.
 * @param locale - Gallery language.
 * @returns Resolves when the gallery is ready.
 */
async function openGallery(page: Page, locale: string): Promise<void> {
  await page.goto(`http://127.0.0.1:4310/?locale=${locale}`);
  await expect(page.locator('#buttons')).toBeVisible();
  await page.evaluate(() => document.fonts.ready);
}

/**
 * Reads the horizontal centre of an element on screen.
 *
 * @param locator - The element.
 * @returns Its centre x in CSS pixels.
 */
async function measureCenterX(locator: Locator): Promise<number> {
  const box = await locator.boundingBox();
  if (!box) throw new Error('Element is not visible.');
  return box.x + box.width / 2;
}

test.describe('component gallery', () => {
  test.beforeEach(async ({ page }, testInfo) => {
    await openGallery(page, readTestMatrix(testInfo.project.name).locale);
  });

  test('follows the language direction and the theme, and passes axe', async ({
    page,
  }, testInfo) => {
    const { colorScheme } = readTestMatrix(testInfo.project.name);
    await expectDocumentDirection(page, testInfo);
    await expect(page.locator('html')).toHaveAttribute('data-theme', colorScheme);
    await expectNoAccessibilityViolations(page, testInfo);
  });

  test('switches language and theme from the header without reloading', async ({
    page,
  }, testInfo) => {
    const { locale, colorScheme } = readTestMatrix(testInfo.project.name);
    const other = locale === 'ar' ? { lang: 'en', dir: 'ltr' } : { lang: 'ar', dir: 'rtl' };
    await page.getByRole('button', { name: locale === 'ar' ? 'English' : 'العربية' }).click();
    await expect(page.locator('html')).toHaveAttribute('lang', other.lang);
    await expect(page.locator('html')).toHaveAttribute('dir', other.dir);
    await page
      .getByRole('switch', { name: other.lang === 'ar' ? 'الوضع الداكن' : 'Dark theme' })
      .click();
    await expect(page.locator('html')).toHaveAttribute(
      'data-theme',
      colorScheme === 'dark' ? 'light' : 'dark',
    );
  });

  test('mirrors layout and motion on screen in RTL', async ({ page }, testInfo) => {
    const rtl = readTestMatrix(testInfo.project.name).dir === 'rtl';
    const towardEnd = (a: number, b: number): boolean => (rtl ? a < b : a > b);

    const switchControl = page.getByTestId('switch-on');
    const thumb = switchControl.locator('span');
    expect(towardEnd(await measureCenterX(thumb), await measureCenterX(switchControl))).toBe(true);

    const progress = page.getByTestId('progress');
    const indicator = progress.locator('div');
    expect(towardEnd(await measureCenterX(progress), await measureCenterX(indicator))).toBe(true);

    const search = page.getByTestId('search-input');
    const searchIcon = search.locator('xpath=preceding-sibling::*[1]');
    expect(towardEnd(await measureCenterX(search), await measureCenterX(searchIcon))).toBe(true);

    // Tailwind 4 mirrors with the CSS `scale` property, not `transform`.
    const scale = await page
      .getByTestId('directional-icon')
      .evaluate((icon) => getComputedStyle(icon).scale);
    expect(scale).toBe(rtl ? '-1 1' : 'none');

    const viewportWidth = page.viewportSize()?.width ?? 0;
    const toastX = await measureCenterX(page.locator('li[data-state="open"]').first());
    expect(towardEnd(toastX, viewportWidth / 2)).toBe(true);
  });

  test('opens a dialog in the centre, traps focus, and returns focus on Esc', async ({
    page,
  }, testInfo) => {
    const { locale } = readTestMatrix(testInfo.project.name);
    const trigger = page.locator('#navigation').getByRole('button', {
      name: locale === 'ar' ? 'إغلاق المتجر' : 'Close store',
    });
    await trigger.click();
    const dialog = page.getByRole('dialog');
    await expect(dialog).toBeVisible();
    const viewportWidth = page.viewportSize()?.width ?? 0;
    expect(Math.abs((await measureCenterX(dialog)) - viewportWidth / 2)).toBeLessThan(2);
    for (let i = 0; i < 5; i += 1) await page.keyboard.press('Tab');
    await expect(dialog.locator(':focus')).toHaveCount(1);
    await expectNoAccessibilityViolations(page, testInfo);
    await page.keyboard.press('Escape');
    await expect(dialog).toBeHidden();
    await expect(trigger).toBeFocused();
  });

  test('moves through the dropdown menu with the keyboard', async ({ page }, testInfo) => {
    const { locale } = readTestMatrix(testInfo.project.name);
    await page.getByRole('button', { name: locale === 'ar' ? 'إجراءات' : 'Actions' }).focus();
    await page.keyboard.press('Enter');
    const items = page.getByRole('menuitem');
    await expect(items.first()).toBeFocused();
    await page.keyboard.press('ArrowDown');
    await expect(items.nth(1)).toBeFocused();
    await page.keyboard.press('Escape');
    await expect(page.getByRole('menu')).toBeHidden();
  });

  test('shows the tooltip on keyboard focus', async ({ page }, testInfo) => {
    const { locale } = readTestMatrix(testInfo.project.name);
    const trigger = page.getByRole('button', {
      name: locale === 'ar' ? 'مرّر أو ركّز هنا' : 'Hover or focus me',
    });
    // Radix closes tooltips on scroll, and focusing an off-screen trigger scrolls the page,
    // so bring it into view first (known limitation, see docs/status.md).
    await trigger.scrollIntoViewIfNeeded();
    // The scroll event fires on a later frame; let it pass before focusing.
    await page.evaluate(
      () =>
        new Promise<void>((resolve) => {
          requestAnimationFrame(() => {
            requestAnimationFrame(() => {
              resolve();
            });
          });
        }),
    );
    await trigger.focus();
    await expect(page.getByRole('tooltip')).toHaveText(
      locale === 'ar' ? 'أضف إلى المكتبة' : 'Add to library',
    );
  });

  for (const section of SECTIONS) {
    test(`matches the reference screenshot of "${section}" @visual`, async ({ page }, testInfo) => {
      test.skip(
        readTestMatrix(testInfo.project.name).browser !== 'chromium',
        'Font rendering differs between engines; screenshots are taken on Chromium only.',
      );
      // The toast is fixed to the viewport and would cover whatever is under it.
      await page.addStyleTag({ content: 'li[data-state="open"] { visibility: hidden; }' });
      await expect(page.locator(`#${section}`)).toHaveScreenshot(`${section}.png`);
    });
  }
});
