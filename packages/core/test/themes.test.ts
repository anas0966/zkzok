// Theme settings against the real test database (docs/tasks/P3-04b-theme-settings.md): the
// draft, publishing numbered versions, images of the store only, permissions, archived
// stores, and what the public context sees (published versions and their images, never the
// draft).
import { randomUUID } from 'node:crypto';
import { runInPublicStoreContext } from '@zkzok/db';
import { describe, expect, it } from 'vitest';
import { mediaAssets } from '../src/modules/media/index.ts';
import {
  createThemePreview,
  listThemeVersions,
  publishTheme,
  readOnlineStore,
  readThemeDraft,
  saveThemeDraft,
  ThemeError,
  themeDrafts,
  themeVersions,
} from '../src/modules/online-store/index.ts';
import { createThemePreviewKey } from '../src/modules/online-store/preview.ts';
import { archiveStore } from '../src/modules/stores/index.ts';
import { addReadyImage, imgproxy } from './media-harness.ts';
import { addMemberWithRole, client, createCatalogStore } from './store-harness.ts';

/**
 * Runs a theme call and returns the error it throws.
 *
 * @param work - The call.
 * @returns The error's code and field.
 */
async function catchThemeError(work: Promise<unknown>): Promise<[string, string | undefined]> {
  try {
    await work;
  } catch (error) {
    if (error instanceof ThemeError) return [error.code, error.field];
    throw error;
  }
  throw new Error('expected a ThemeError');
}

describe('the theme draft and its versions', () => {
  it('saves a draft without changing the store, then publishes numbered versions', async () => {
    const { owner, storeId } = await createCatalogStore();
    const image = await addReadyImage(storeId, 'hero');
    expect(await readThemeDraft(client, owner, storeId)).toEqual({
      images: [],
      settings: {},
      updatedAt: null,
      publishedVersion: null,
      unpublishedChanges: false,
    });
    const saved = await saveThemeDraft(client, owner, storeId, {
      accent: '#0F766E',
      hero: { heading: { ar: 'كتان الصيف', en: 'Summer linen' }, imageId: image },
      values: [{ icon: 'truck', title: { ar: 'توصيل سريع' } }],
    });
    expect(saved).toMatchObject({
      settings: { accent: '#0f766e' },
      publishedVersion: null,
      unpublishedChanges: true,
    });
    // Saving changes nothing on the store.
    const unpublished = (await readOnlineStore({ database: client, urls: imgproxy }, storeId))
      ?.theme;
    expect(unpublished?.version).toBeNull();
    expect(unpublished?.settings).toMatchObject({ accent: null, announcement: null });

    expect(await publishTheme(client, owner, storeId)).toEqual({ version: 1 });
    expect(await readThemeDraft(client, owner, storeId)).toMatchObject({
      publishedVersion: 1,
      unpublishedChanges: false,
    });
    const shown = await readOnlineStore({ database: client, urls: imgproxy }, storeId, {
      locale: 'en',
    });
    expect(shown?.theme.version).toBe(1);
    expect(shown?.theme.settings).toMatchObject({
      accent: { color: '#0f766e', foreground: 'light' },
      hero: { heading: 'Summer linen', image: { id: image, alt: 'hero' } },
      values: [{ icon: 'truck', title: 'توصيل سريع', text: null }],
    });
    expect(JSON.stringify(shown?.theme)).not.toContain('imageId');

    await saveThemeDraft(client, owner, storeId, { announcement: { text: { ar: 'جديد' } } });
    expect((await readThemeDraft(client, owner, storeId)).unpublishedChanges).toBe(true);
    expect(await publishTheme(client, owner, storeId)).toEqual({ version: 2 });
    const second = await readOnlineStore({ database: client, urls: imgproxy }, storeId);
    expect(second?.theme).toMatchObject({
      version: 2,
      settings: { announcement: 'جديد', accent: null },
    });
  });

  it('gives two publications at once their own numbers', async () => {
    const { owner, storeId } = await createCatalogStore();
    const versions = await Promise.all([
      publishTheme(client, owner, storeId),
      publishTheme(client, owner, storeId),
    ]);
    expect(versions.map((entry) => entry.version).sort()).toEqual([1, 2]);
  });

  it('accepts only the store’s own ready images', async () => {
    const { owner, storeId } = await createCatalogStore();
    const other = await createCatalogStore();
    const foreign = await addReadyImage(other.storeId);
    expect(
      await catchThemeError(
        saveThemeDraft(client, owner, storeId, { story: { imageId: foreign } }),
      ),
    ).toEqual(['VALIDATION', 'story.imageId']);
    expect(
      await catchThemeError(saveThemeDraft(client, owner, storeId, { accent: 'red' })),
    ).toEqual(['VALIDATION', 'accent']);
  });

  it('lets settings viewers read, only editors save and publish, and nobody in an archived store', async () => {
    const { owner, storeId, accountId } = await createCatalogStore();
    const manager = await addMemberWithRole(owner, accountId, storeId, 'manager');
    const support = await addMemberWithRole(owner, accountId, storeId, 'support');
    await readThemeDraft(client, manager, storeId);
    expect(await catchThemeError(saveThemeDraft(client, manager, storeId, {}))).toEqual([
      'FORBIDDEN',
      undefined,
    ]);
    expect(await catchThemeError(publishTheme(client, manager, storeId))).toEqual([
      'FORBIDDEN',
      undefined,
    ]);
    expect((await catchThemeError(readThemeDraft(client, support, storeId)))[0]).toBe('FORBIDDEN');
    expect((await catchThemeError(readThemeDraft(client, randomUUID(), storeId)))[0]).toBe(
      'NOT_FOUND',
    );
    await archiveStore(client, owner, storeId);
    expect((await catchThemeError(publishTheme(client, owner, storeId)))[0]).toBe('ARCHIVED');
  });
});

describe('the public context and themes', () => {
  it('sees published versions and their images, never the draft', async () => {
    const { owner, storeId } = await createCatalogStore();
    const published = await addReadyImage(storeId);
    const draftOnly = await addReadyImage(storeId);
    await saveThemeDraft(client, owner, storeId, { hero: { imageId: published } });
    await publishTheme(client, owner, storeId);
    await saveThemeDraft(client, owner, storeId, { hero: { imageId: draftOnly } });
    const seen = await runInPublicStoreContext(client, storeId, async (tx) => ({
      drafts: await tx.select().from(themeDrafts),
      versions: (await tx.select().from(themeVersions)).map((row) => row.version),
      media: (await tx.select({ id: mediaAssets.id }).from(mediaAssets)).map((row) => row.id),
    }));
    expect(seen).toEqual({ drafts: [], versions: [1], media: [published] });
  });
});

describe('the draft’s preview (P3-06a)', () => {
  it('shows the draft and its images with a valid token, the published version otherwise', async () => {
    const { owner, storeId } = await createCatalogStore();
    const other = await createCatalogStore(owner);
    const previewKey = createThemePreviewKey('test-only-secret-with-at-least-32-characters');
    const dependencies = { database: client, urls: imgproxy, previewKey };
    await saveThemeDraft(client, owner, storeId, { announcement: { text: { ar: 'منشور' } } });
    await publishTheme(client, owner, storeId);
    const image = await addReadyImage(storeId, 'draft');
    await saveThemeDraft(client, owner, storeId, {
      announcement: { text: { ar: 'مسودة' } },
      hero: { imageId: image },
    });
    const { token } = await createThemePreview(client, previewKey, owner, storeId);
    const preview = (await readOnlineStore(dependencies, storeId, { preview: token }))?.theme;
    expect(preview?.preview).toBe(true);
    expect(preview?.settings.announcement).toBe('مسودة');
    // The draft's image is not public; the preview reads it in the store's own context.
    expect(preview?.settings.hero.image?.id).toBe(image);
    for (const choice of [{}, { preview: 'v1.x.1.y' }]) {
      const shown = (await readOnlineStore(dependencies, storeId, choice))?.theme;
      expect(shown).toMatchObject({ preview: false, version: 1 });
      expect(shown?.settings.announcement).toBe('منشور');
    }
    // Another store's token, or no key on the server, shows the published version.
    const foreign = await createThemePreview(client, previewKey, owner, other.storeId);
    expect(
      (await readOnlineStore(dependencies, storeId, { preview: foreign.token }))?.theme.preview,
    ).toBe(false);
    expect(
      (await readOnlineStore({ database: client, urls: imgproxy }, storeId, { preview: token }))
        ?.theme.preview,
    ).toBe(false);
  });

  it('issues previews to settings viewers, and lists published versions newest first', async () => {
    const { owner, storeId } = await createCatalogStore();
    const previewKey = createThemePreviewKey('test-only-secret-with-at-least-32-characters');
    await publishTheme(client, owner, storeId);
    await publishTheme(client, owner, storeId);
    expect(
      (await listThemeVersions(client, owner, storeId)).map(({ version, publishedBy }) => [
        version,
        publishedBy,
      ]),
    ).toEqual([
      [2, owner],
      [1, owner],
    ]);
    await expect(
      createThemePreview(client, previewKey, randomUUID(), storeId),
    ).rejects.toMatchObject({ code: 'NOT_FOUND' });
  });
});
