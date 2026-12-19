// Content pages against the real test database (docs/tasks/P3-06b-content-pages.md): saving
// texts per store language with a link built from the title, sanitized content, taken links,
// the store's languages, permissions and archived stores, bulk show, hide and delete, the
// store's limit, and what the public context sees (visible pages only, unless previewing).
import { randomUUID } from 'node:crypto';
import { runInPublicStoreContext, runInTenantContext } from '@zkzok/db';
import { describe, expect, it } from 'vitest';
import {
  ContentPageError,
  PAGE_LIMITS,
  createContentPage,
  createThemePreview,
  deleteContentPages,
  findContentPage,
  findOnlineStoreContentPage,
  listContentPages,
  setContentPagesPublished,
  storePages,
  updateContentPage,
} from '../src/modules/online-store/index.ts';
import { createThemePreviewKey } from '../src/modules/online-store/preview.ts';
import { archiveStore } from '../src/modules/stores/index.ts';
import { imgproxy } from './media-harness.ts';
import { addMemberWithRole, client, createCatalogStore, readItem } from './store-harness.ts';

const previewKey = createThemePreviewKey('test-only-secret-with-at-least-32-characters');
const shop = { database: client, urls: imgproxy, previewKey };

/**
 * Runs a content page call and returns the error it throws.
 *
 * @param work - The call.
 * @returns The error's code and field.
 */
async function catchPageError(work: Promise<unknown>): Promise<[string, string | undefined]> {
  try {
    await work;
  } catch (error) {
    if (error instanceof ContentPageError) return [error.code, error.field];
    throw error;
  }
  throw new Error('expected a ContentPageError');
}

describe('saving content pages', () => {
  it('builds the link from the title, keeps texts per language and sanitizes the content', async () => {
    const { owner, storeId } = await createCatalogStore();
    const about = await createContentPage(client, owner, storeId, {
      title: { ar: 'من نحن', en: 'About us' },
      bodyHtml: {
        ar: '<p>نصنع <strong>الكتان</strong></p><script>alert(1)</script>',
        en: '<p onclick="x()">We make linen</p>',
      },
      seoTitle: { en: 'About Urban Threads' },
    });
    expect(about).toMatchObject({
      handle: 'من-نحن',
      title: { ar: 'من نحن', en: 'About us' },
      bodyHtml: { ar: '<p>نصنع <strong>الكتان</strong></p>', en: '<p>We make linen</p>' },
      seoTitle: { en: 'About Urban Threads' },
      seoDescription: {},
      published: true,
      publishAt: null,
    });
    // The same title again gets a number; a chosen link is kept as written.
    const again = await createContentPage(client, owner, storeId, { title: { ar: 'من نحن' } });
    expect(again.handle).toBe('من-نحن-2');
    const contact = await createContentPage(client, owner, storeId, {
      title: { ar: 'تواصل' },
      handle: 'Contact Us',
      published: false,
    });
    expect(contact.handle).toBe('contact-us');

    // Changing to a taken link is refused: the merchant chose it.
    expect(
      await catchPageError(
        updateContentPage(client, owner, storeId, contact.id, {
          title: { ar: 'تواصل' },
          handle: 'من-نحن',
        }),
      ),
    ).toEqual(['HANDLE_TAKEN', 'handle']);
    const renamed = await updateContentPage(client, owner, storeId, contact.id, {
      title: { ar: 'تواصل معنا' },
      published: true,
      publishAt: '2030-01-01T00:00:00.000Z',
    });
    // Without a new link, the page keeps its own.
    expect(renamed).toMatchObject({ handle: 'contact-us', title: { ar: 'تواصل معنا' } });
    expect(renamed.publishAt?.toISOString()).toBe('2030-01-01T00:00:00.000Z');

    const list = await listContentPages(client, owner, storeId);
    expect(list.map((page) => page.handle)).toEqual(['contact-us', 'من-نحن-2', 'من-نحن']);
    expect(readItem(list, 0)).toMatchObject({ title: { ar: 'تواصل معنا' }, published: true });
    expect(await findContentPage(client, owner, storeId, about.id)).toEqual(about);
  });

  it('needs a title in the store’s language and refuses languages the store does not offer', async () => {
    const { owner, storeId } = await createCatalogStore();
    expect(
      await catchPageError(createContentPage(client, owner, storeId, { title: { en: 'About' } })),
    ).toEqual(['VALIDATION', 'title.ar']);
    expect(
      await catchPageError(
        createContentPage(client, owner, storeId, { title: { ar: 'من نحن', fr: 'À propos' } }),
      ),
    ).toEqual(['VALIDATION', 'title.fr']);
    expect(
      await catchPageError(
        createContentPage(client, owner, storeId, {
          title: { ar: 'من نحن' },
          bodyHtml: { ar: 'x'.repeat(PAGE_LIMITS.bodyLength + 1) },
        }),
      ),
    ).toEqual(['VALIDATION', 'bodyHtml.ar']);
    expect(await catchPageError(findContentPage(client, owner, storeId, randomUUID()))).toEqual([
      'NOT_FOUND',
      undefined,
    ]);
  });

  it('shows, hides and deletes pages in bulk, only the store’s own', async () => {
    const { owner, storeId } = await createCatalogStore();
    const other = await createCatalogStore();
    const first = await createContentPage(client, owner, storeId, { title: { ar: 'أ' } });
    const second = await createContentPage(client, owner, storeId, { title: { ar: 'ب' } });
    const foreign = await createContentPage(client, other.owner, other.storeId, {
      title: { ar: 'ج' },
    });
    expect(
      await setContentPagesPublished(client, owner, storeId, [first.id, foreign.id], false),
    ).toBe(1);
    expect(await setContentPagesPublished(client, owner, storeId, [first.id], false)).toBe(0);
    expect(
      await deleteContentPages(client, owner, storeId, [first.id, second.id, foreign.id]),
    ).toEqual({ deleted: 2, titles: ['أ', 'ب'] });
    expect(await listContentPages(client, owner, storeId)).toEqual([]);
    expect(await listContentPages(client, other.owner, other.storeId)).toHaveLength(1);
  });

  it('lets settings viewers read, only editors write, and nobody write in an archived store', async () => {
    const { owner, storeId, accountId } = await createCatalogStore();
    const page = await createContentPage(client, owner, storeId, { title: { ar: 'من نحن' } });
    const manager = await addMemberWithRole(owner, accountId, storeId, 'manager');
    const support = await addMemberWithRole(owner, accountId, storeId, 'support');
    expect(await listContentPages(client, manager, storeId)).toHaveLength(1);
    expect(
      await catchPageError(createContentPage(client, manager, storeId, { title: { ar: 'x' } })),
    ).toEqual(['FORBIDDEN', undefined]);
    expect((await catchPageError(deleteContentPages(client, manager, storeId, [page.id])))[0]).toBe(
      'FORBIDDEN',
    );
    expect((await catchPageError(listContentPages(client, support, storeId)))[0]).toBe('FORBIDDEN');
    expect((await catchPageError(listContentPages(client, randomUUID(), storeId)))[0]).toBe(
      'NOT_FOUND',
    );
    await archiveStore(client, owner, storeId);
    expect(await listContentPages(client, owner, storeId)).toHaveLength(1);
    expect(
      (
        await catchPageError(
          updateContentPage(client, owner, storeId, page.id, { title: { ar: 'y' } }),
        )
      )[0],
    ).toBe('ARCHIVED');
  });

  it('stops at the store’s limit of pages', async () => {
    const { owner, storeId } = await createCatalogStore();
    await runInTenantContext(client, { storeId }, (tx) =>
      tx.insert(storePages).values(
        Array.from({ length: PAGE_LIMITS.perStore }, (_, index) => ({
          storeId,
          handle: `page-${String(index)}`,
          title: { ar: `صفحة ${String(index)}` },
        })),
      ),
    );
    expect(
      await catchPageError(createContentPage(client, owner, storeId, { title: { ar: 'زائدة' } })),
    ).toEqual(['LIMIT_REACHED', undefined]);
  });
});

describe('content pages in the store', () => {
  it('shows visible pages in the asked language, never hidden or scheduled ones', async () => {
    const { owner, storeId } = await createCatalogStore();
    await createContentPage(client, owner, storeId, {
      title: { ar: 'من نحن', en: 'About us' },
      handle: 'about',
      bodyHtml: { ar: '<p>عربي</p>' },
      seoDescription: { ar: 'متجر كتان' },
    });
    await createContentPage(client, owner, storeId, {
      title: { ar: 'مسودة' },
      handle: 'draft',
      published: false,
    });
    await createContentPage(client, owner, storeId, {
      title: { ar: 'لاحقًا' },
      handle: 'later',
      publishAt: '2030-01-01T00:00:00.000Z',
    });
    // English where written, the store's language where not.
    expect(await findOnlineStoreContentPage(shop, storeId, 'about', { locale: 'en' })).toEqual({
      page: {
        handle: 'about',
        title: 'About us',
        bodyHtml: '<p>عربي</p>',
        seo: { title: 'About us', description: 'متجر كتان' },
      },
      preview: false,
    });
    expect(await findOnlineStoreContentPage(shop, storeId, 'draft')).toBeNull();
    expect(await findOnlineStoreContentPage(shop, storeId, 'later')).toBeNull();
    expect(await findOnlineStoreContentPage(shop, storeId, 'missing')).toBeNull();
    // The public context itself sees the visible page only.
    const seen = await runInPublicStoreContext(client, storeId, (tx) =>
      tx.select({ handle: storePages.handle }).from(storePages),
    );
    expect(seen).toEqual([{ handle: 'about' }]);
  });

  it('shows a hidden page with the store’s own preview token only', async () => {
    const { owner, storeId } = await createCatalogStore();
    const other = await createCatalogStore();
    await createContentPage(client, owner, storeId, {
      title: { ar: 'مسودة' },
      handle: 'draft',
      published: false,
    });
    const { token } = await createThemePreview(client, previewKey, owner, storeId);
    const foreign = await createThemePreview(client, previewKey, other.owner, other.storeId);
    expect(
      await findOnlineStoreContentPage(shop, storeId, 'draft', { preview: token }),
    ).toMatchObject({ page: { title: 'مسودة' }, preview: true });
    expect(
      await findOnlineStoreContentPage(shop, storeId, 'draft', { preview: foreign.token }),
    ).toBeNull();
    expect(
      await findOnlineStoreContentPage(shop, storeId, 'draft', { preview: 'v1.bad.1.sig' }),
    ).toBeNull();
  });
});
