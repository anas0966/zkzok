// The theme editor's GraphQL fields (docs/tasks/P3-06a-themes-editor.md): the draft with its
// images, saving with the strict schema, publishing, the history with names, previews, the
// storefront address, and who may do what.
import { describe, expect, it } from 'vitest';
import { readData, runAs } from './graphql-harness.ts';
import { createPerson } from './identity-harness.ts';
import { addReadyImage } from './media-harness.ts';
import { addMemberWithRole, createCatalogStore } from './store-harness.ts';

const DRAFT_FIELDS = `settings publishedVersion unpublishedChanges updatedAt images { id alt }`;

describe('the theme editor’s GraphQL fields', () => {
  it('saves the draft, publishes it with a named history, and previews it', async () => {
    // A real person publishes, so the history names them.
    const { userId: owner } = await createPerson({ name: 'Huda Saleh' });
    const { storeId } = await createCatalogStore(owner);
    const image = await addReadyImage(storeId, 'hero');
    const saved = readData<{ saveThemeDraft: { settings: unknown; images: unknown[] } }>(
      await runAs(
        owner,
        `mutation ($storeId: ID!, $settings: JSON!) { saveThemeDraft(storeId: $storeId, settings: $settings) { ${DRAFT_FIELDS} } }`,
        {
          storeId,
          settings: { accent: '#0F766E', hero: { heading: { ar: 'صيف' }, imageId: image } },
        },
      ),
    );
    expect(saved.saveThemeDraft).toMatchObject({
      settings: { accent: '#0f766e', hero: { heading: { ar: 'صيف' }, imageId: image } },
      images: [{ id: image, alt: 'hero' }],
      unpublishedChanges: true,
    });
    const published = readData<{ publishTheme: { publishedVersion: number } }>(
      await runAs(
        owner,
        `mutation ($storeId: ID!) { publishTheme(storeId: $storeId) { ${DRAFT_FIELDS} } }`,
        {
          storeId,
        },
      ),
    );
    expect(published.publishTheme).toMatchObject({
      publishedVersion: 1,
      unpublishedChanges: false,
    });
    const history = readData<{ themeVersions: { version: number; publishedBy: string | null }[] }>(
      await runAs(
        owner,
        `query ($storeId: ID!) { themeVersions(storeId: $storeId) { version publishedAt publishedBy } }`,
        {
          storeId,
        },
      ),
    );
    expect(history.themeVersions).toEqual([
      expect.objectContaining({ version: 1, publishedBy: 'Huda Saleh' }),
    ]);
    const preview = readData<{ createThemePreview: { token: string } }>(
      await runAs(
        owner,
        `mutation ($storeId: ID!) { createThemePreview(storeId: $storeId) { token expiresAt } }`,
        {
          storeId,
        },
      ),
    );
    expect(preview.createThemePreview.token).toMatch(/^v1\./u);
    const store = readData<{ store: { storefrontUrl: string; subdomain: string } }>(
      await runAs(owner, `query ($id: ID!) { store(id: $id) { subdomain storefrontUrl } }`, {
        id: storeId,
      }),
    );
    expect(store.store.storefrontUrl).toBe(`https://${store.store.subdomain}.zkzok.com`);
  });

  it('refuses settings outside the schema, naming the field', async () => {
    const { owner, storeId } = await createCatalogStore();
    const result = await runAs(
      owner,
      `mutation ($storeId: ID!, $settings: JSON!) { saveThemeDraft(storeId: $storeId, settings: $settings) { settings } }`,
      { storeId, settings: { accent: 'red; background: url(x)' } },
    );
    expect(result.errors?.[0]?.extensions).toMatchObject({ code: 'VALIDATION', field: 'accent' });
  });

  it('lets a settings viewer read and preview, never save or publish', async () => {
    const { owner, accountId, storeId } = await createCatalogStore();
    // A manager views the store's settings and cannot change them (P1-05 templates).
    const viewer = await addMemberWithRole(owner, accountId, storeId, 'manager');
    const read = await runAs(
      viewer,
      `query ($storeId: ID!) { themeDraft(storeId: $storeId) { settings } }`,
      {
        storeId,
      },
    );
    expect(read.errors).toBeUndefined();
    const preview = await runAs(
      viewer,
      `mutation ($storeId: ID!) { createThemePreview(storeId: $storeId) { token } }`,
      {
        storeId,
      },
    );
    expect(preview.errors).toBeUndefined();
    for (const mutation of [
      `mutation ($storeId: ID!) { saveThemeDraft(storeId: $storeId, settings: {}) { settings } }`,
      `mutation ($storeId: ID!) { publishTheme(storeId: $storeId) { publishedVersion } }`,
    ]) {
      const refused = await runAs(viewer, mutation, { storeId });
      expect(refused.errors?.[0]?.extensions['code']).toBe('FORBIDDEN');
    }
  });
});
