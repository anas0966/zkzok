// Redirects and online store preferences against the real test database
// (docs/tasks/P3-06d-redirects-preferences.md): normalized paths and safe targets, taken
// paths, CSV-style imports with a report, automatic redirects when a product's address
// changes (no chains, no loops), resolving with the language prefix and counting visits, and
// the preferences with a password that is never read back and access tokens it ends.
import { randomUUID } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { createProduct, updateProduct } from '../src/modules/catalog/index.ts';
import {
  connectOnlineStoreToCatalog,
  createRedirect,
  createStoreAccessKey,
  createThemePreview,
  deleteRedirects,
  importRedirects,
  listRedirects,
  normalizeRedirectPath,
  readOnlineStore,
  readStorePreferences,
  StoreSettingsError,
  resolveStoreRedirect,
  saveStorePreferences,
  requestStoreAccess,
  updateRedirect,
} from '../src/modules/online-store/index.ts';
import { createThemePreviewKey } from '../src/modules/online-store/preview.ts';
import { archiveStore } from '../src/modules/stores/index.ts';
import { addReadyImage, imgproxy } from './media-harness.ts';
import { addMemberWithRole, client, createCatalogStore } from './store-harness.ts';

const previewKey = createThemePreviewKey('test-only-secret-with-at-least-32-characters');
const accessKey = createStoreAccessKey('test-only-secret-with-at-least-32-characters');
const shop = { database: client, urls: imgproxy, previewKey, accessKey };

connectOnlineStoreToCatalog();

/**
 * Runs a call and returns the redirect or preferences error it throws.
 *
 * @param work - The call.
 * @returns The error's code and field.
 */
async function catchStoreSettingsError(
  work: Promise<unknown>,
): Promise<[string, string | undefined]> {
  try {
    await work;
  } catch (error) {
    if (error instanceof StoreSettingsError) return [error.code, error.field];
    throw error;
  }
  throw new Error('expected a StoreSettingsError');
}

describe('redirect paths', () => {
  it('normalizes the old path and refuses what is not a path of the store', () => {
    expect(normalizeRedirectPath(' /Shop/Summer-Sale/ ')).toBe('/Shop/Summer-Sale');
    expect(normalizeRedirectPath('/product/shirt?ref=x#top')).toBe('/product/shirt');
    expect(normalizeRedirectPath('/%D9%82%D9%85%D9%8A%D8%B5')).toBe('/قميص');
    expect(normalizeRedirectPath('https://shop.example/a')).toBeNull();
    expect(normalizeRedirectPath('//evil.test')).toBeNull();
    expect(normalizeRedirectPath('no-slash')).toBeNull();
  });
});

describe('managing redirects', () => {
  it('creates, edits, lists with visits, and deletes redirects', async () => {
    const { owner, storeId } = await createCatalogStore();
    const sale = await createRedirect(client, owner, storeId, {
      from: '/shop/summer-sale/',
      to: '/collections/sale',
    });
    expect(sale).toMatchObject({
      fromPath: '/shop/summer-sale',
      toPath: '/collections/sale',
      source: 'manual',
      visits: 0,
    });
    // The old path is the redirect's: a second one is refused; so is a loop or an unsafe target.
    expect(
      await catchStoreSettingsError(
        createRedirect(client, owner, storeId, { from: '/shop/summer-sale', to: '/' }),
      ),
    ).toEqual(['PATH_TAKEN', 'from']);
    expect(
      await catchStoreSettingsError(
        createRedirect(client, owner, storeId, { from: '/a', to: '/a/' }),
      ),
    ).toEqual(['VALIDATION', 'to']);
    for (const to of ['javascript:alert(1)', '//evil.test', '/\\evil.test', 'ftp://x']) {
      expect(
        await catchStoreSettingsError(createRedirect(client, owner, storeId, { from: '/b', to })),
      ).toEqual(['VALIDATION', 'to']);
    }
    await updateRedirect(client, owner, storeId, sale.id, {
      from: '/shop/summer-sale',
      to: 'https://instagram.com/urban',
    });
    expect(await resolveStoreRedirect(shop, storeId, '/shop/summer-sale')).toEqual({
      location: 'https://instagram.com/urban',
    });
    await resolveStoreRedirect(shop, storeId, '/shop/summer-sale');
    const page = await listRedirects(client, owner, storeId, { search: 'summer' });
    expect(page).toMatchObject({ total: 1, items: [{ id: sale.id, visits: 2 }] });
    expect(await deleteRedirects(client, owner, storeId, [sale.id, randomUUID()])).toBe(1);
    expect(await resolveStoreRedirect(shop, storeId, '/shop/summer-sale')).toBeNull();
  });

  it('imports rows, updating taken paths and reporting refused ones', async () => {
    const { owner, storeId } = await createCatalogStore();
    await createRedirect(client, owner, storeId, { from: '/old', to: '/' });
    const report = await importRedirects(client, owner, storeId, [
      { from: '/category/women/dresses', to: '/collections/dresses' },
      { from: '/old', to: '/collections/new' },
      { from: 'not-a-path', to: '/' },
      { from: '/c', to: 'javascript:x' },
    ]);
    expect(report).toEqual({
      created: 1,
      updated: 1,
      refused: [
        { line: 3, field: 'from' },
        { line: 4, field: 'to' },
      ],
    });
    const { items } = await listRedirects(client, owner, storeId, {});
    expect(items.map((item) => [item.fromPath, item.toPath, item.source])).toEqual(
      expect.arrayContaining([
        ['/category/women/dresses', '/collections/dresses', 'import'],
        ['/old', '/collections/new', 'import'],
      ]),
    );
  });

  it('follows a store language’s prefix, keeping it on the store’s own target', async () => {
    const { owner, storeId } = await createCatalogStore();
    await createRedirect(client, owner, storeId, {
      from: '/products/linen-shirt',
      to: '/products/linen-oversized-shirt',
    });
    await createRedirect(client, owner, storeId, {
      from: '/en/products/old',
      to: '/en/products/new',
    });
    expect(await resolveStoreRedirect(shop, storeId, '/en/products/linen-shirt')).toEqual({
      location: '/en/products/linen-oversized-shirt',
    });
    expect(await resolveStoreRedirect(shop, storeId, '/en/products/old')).toEqual({
      location: '/en/products/new',
    });
    expect(await resolveStoreRedirect(shop, storeId, '/fr/products/linen-shirt')).toBeNull();
  });

  it('redirects a product’s old address when it changes, without chains or loops', async () => {
    const { owner, storeId } = await createCatalogStore();
    const shirt = await createProduct(client, owner, storeId, {
      title: 'Shirt',
      handle: 'shirt',
      status: 'active',
      variants: [{ priceMinor: 1000 }],
    });
    const save = (handle: string) =>
      updateProduct(client, owner, storeId, shirt.product.id, {
        title: 'Shirt',
        handle,
        status: 'active',
        variants: [{ id: shirt.variants[0]?.id, priceMinor: 1000 }],
      });
    await save('linen-shirt');
    await save('linen-oversized-shirt');
    const { items } = await listRedirects(client, owner, storeId, {});
    // Both old addresses lead straight to the newest one.
    expect(items.map((item) => [item.fromPath, item.toPath, item.source]).sort()).toEqual([
      ['/products/linen-shirt', '/products/linen-oversized-shirt', 'automatic'],
      ['/products/shirt', '/products/linen-oversized-shirt', 'automatic'],
    ]);
    // Going back to an old address drops the redirect from it.
    await save('shirt');
    expect(
      (await listRedirects(client, owner, storeId, {})).items.map((item) => item.fromPath).sort(),
    ).toEqual(['/products/linen-oversized-shirt', '/products/linen-shirt']);
    // Turned off, a change leaves no redirect.
    await saveStorePreferences(client, owner, storeId, { autoRedirect: false });
    await save('plain-shirt');
    expect((await listRedirects(client, owner, storeId, {})).total).toBe(2);
  });

  it('lets settings viewers read, only editors write, and nobody write in an archived store', async () => {
    const { owner, storeId, accountId } = await createCatalogStore();
    const manager = await addMemberWithRole(owner, accountId, storeId, 'manager');
    expect((await listRedirects(client, manager, storeId, {})).total).toBe(0);
    expect(
      (
        await catchStoreSettingsError(
          createRedirect(client, manager, storeId, { from: '/a', to: '/' }),
        )
      )[0],
    ).toBe('FORBIDDEN');
    await archiveStore(client, owner, storeId);
    expect(
      (
        await catchStoreSettingsError(
          createRedirect(client, owner, storeId, { from: '/a', to: '/' }),
        )
      )[0],
    ).toBe('ARCHIVED');
  });
});

describe('online store preferences', () => {
  it('keeps the home page’s listing and share image, shown to shoppers', async () => {
    const { owner, storeId } = await createCatalogStore();
    const image = await addReadyImage(storeId, 'share');
    const saved = await saveStorePreferences(client, owner, storeId, {
      homeTitle: { ar: 'ملابس كتان', en: 'Linen clothes' },
      homeDescription: { ar: 'قمصان وفساتين' },
      shareImageId: image,
    });
    expect(saved).toMatchObject({
      homeTitle: { ar: 'ملابس كتان', en: 'Linen clothes' },
      shareImage: { id: image },
      passwordEnabled: false,
      passwordSet: false,
      autoRedirect: true,
    });
    const store = await readOnlineStore(shop, storeId, { locale: 'en' });
    expect(store?.preferences).toMatchObject({
      home: { title: 'Linen clothes', description: 'قمصان وفساتين' },
      shareImage: { id: image },
    });
    expect(store?.locked).toBe(false);
    expect(
      await catchStoreSettingsError(
        saveStorePreferences(client, owner, storeId, { shareImageId: randomUUID() }),
      ),
    ).toEqual(['VALIDATION', 'shareImageId']);
  });

  it('locks the store behind a password until a valid access token or preview', async () => {
    const { owner, storeId } = await createCatalogStore();
    expect(
      await catchStoreSettingsError(
        saveStorePreferences(client, owner, storeId, { passwordEnabled: true }),
      ),
    ).toEqual(['VALIDATION', 'password']);
    const saved = await saveStorePreferences(client, owner, storeId, {
      passwordEnabled: true,
      password: 'open-sesame',
      passwordMessage: { ar: 'نعود قريبًا' },
    });
    expect(saved).toMatchObject({ passwordEnabled: true, passwordSet: true });
    expect(JSON.stringify(saved)).not.toContain('open-sesame');
    expect(JSON.stringify(await readStorePreferences(client, owner, storeId))).not.toContain(
      'scrypt',
    );

    const locked = await readOnlineStore(shop, storeId);
    expect(locked).toMatchObject({ locked: true, preferences: { passwordMessage: 'نعود قريبًا' } });
    expect(await requestStoreAccess(shop, storeId, 'wrong-guess')).toBeNull();
    const access = await requestStoreAccess(shop, storeId, 'open-sesame');
    expect(access?.token).toMatch(/^v1\./u);
    expect((await readOnlineStore(shop, storeId, { access: access?.token }))?.locked).toBe(false);
    const { token: preview } = await createThemePreview(client, previewKey, owner, storeId);
    expect((await readOnlineStore(shop, storeId, { preview }))?.locked).toBe(false);

    // A new password ends every earlier access.
    await saveStorePreferences(client, owner, storeId, {
      passwordEnabled: true,
      password: 'new-password',
    });
    expect((await readOnlineStore(shop, storeId, { access: access?.token }))?.locked).toBe(true);
    // Turned off, the store is open to all.
    await saveStorePreferences(client, owner, storeId, { passwordEnabled: false });
    expect((await readOnlineStore(shop, storeId))?.locked).toBe(false);
  });
});
