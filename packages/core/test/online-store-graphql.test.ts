// The theme editor's GraphQL fields (docs/tasks/P3-06a-themes-editor.md): the draft with its
// images, saving with the strict schema, publishing, the history with names, previews, the
// storefront address, and who may do what; content pages (P3-06b) with their activity log.
import { describe, expect, it } from 'vitest';
import { listAuditEvents } from '../src/modules/audit/index.ts';
import { readData, runAs } from './graphql-harness.ts';
import { createPerson } from './identity-harness.ts';
import { addReadyImage } from './media-harness.ts';
import { addMemberWithRole, client, createCatalogStore } from './store-harness.ts';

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

describe('the content pages’ GraphQL fields (P3-06b)', () => {
  const PAGE_FIELDS = `id handle template title bodyHtml seoTitle published publishAt visible`;

  it('creates, lists, saves, hides and deletes pages, recording the deletion and publishing', async () => {
    const { userId: owner } = await createPerson({ name: 'Huda Saleh' });
    const { storeId, accountId } = await createCatalogStore(owner);
    const created = readData<{ createContentPage: { id: string; handle: string } }>(
      await runAs(
        owner,
        `mutation ($storeId: ID!, $input: ContentPageInput!) { createContentPage(storeId: $storeId, input: $input) { ${PAGE_FIELDS} } }`,
        {
          storeId,
          input: {
            title: { ar: 'من نحن', en: 'About us' },
            bodyHtml: { ar: '<p>نصنع الكتان</p>' },
            handle: 'about',
          },
        },
      ),
    ).createContentPage;
    expect(created).toMatchObject({
      handle: 'about',
      template: 'page',
      title: { ar: 'من نحن', en: 'About us' },
      bodyHtml: { ar: '<p>نصنع الكتان</p>' },
      seoTitle: {},
      published: true,
      publishAt: null,
      visible: true,
    });
    const scheduled = readData<{ updateContentPage: { visible: boolean; publishAt: string } }>(
      await runAs(
        owner,
        `mutation ($storeId: ID!, $id: ID!, $input: ContentPageInput!) { updateContentPage(storeId: $storeId, id: $id, input: $input) { ${PAGE_FIELDS} } }`,
        {
          storeId,
          id: created.id,
          input: { title: { ar: 'من نحن' }, publishAt: '2030-01-01T00:00:00.000Z' },
        },
      ),
    ).updateContentPage;
    expect(scheduled).toMatchObject({ visible: false, publishAt: '2030-01-01T00:00:00.000Z' });
    const taken = await runAs(
      owner,
      `mutation ($storeId: ID!, $input: ContentPageInput!) { createContentPage(storeId: $storeId, input: $input) { id } }`,
      { storeId, input: { title: { ar: 'تواصل' }, handle: 'contact' } },
    );
    const other = readData<{ createContentPage: { id: string } }>(taken).createContentPage;
    const refused = await runAs(
      owner,
      `mutation ($storeId: ID!, $id: ID!, $input: ContentPageInput!) { updateContentPage(storeId: $storeId, id: $id, input: $input) { id } }`,
      { storeId, id: other.id, input: { title: { ar: 'تواصل' }, handle: 'about' } },
    );
    expect(refused.errors?.[0]?.extensions).toMatchObject({
      code: 'HANDLE_TAKEN',
      field: 'handle',
    });
    const hidden = readData<{ setContentPagesPublished: number }>(
      await runAs(
        owner,
        `mutation ($storeId: ID!, $ids: [ID!]!) { setContentPagesPublished(storeId: $storeId, ids: $ids, published: false) }`,
        { storeId, ids: [created.id, other.id] },
      ),
    );
    expect(hidden.setContentPagesPublished).toBe(2);
    const listed = readData<{ contentPages: { handle: string; published: boolean }[] }>(
      await runAs(
        owner,
        `query ($storeId: ID!) { contentPages(storeId: $storeId) { handle published } }`,
        {
          storeId,
        },
      ),
    );
    expect(listed.contentPages).toEqual([
      { handle: 'contact', published: false },
      { handle: 'about', published: false },
    ]);
    const deleted = readData<{ deleteContentPages: number }>(
      await runAs(
        owner,
        `mutation ($storeId: ID!, $ids: [ID!]!) { deleteContentPages(storeId: $storeId, ids: $ids) }`,
        { storeId, ids: [created.id, other.id] },
      ),
    );
    expect(deleted.deleteContentPages).toBe(2);
    readData(
      await runAs(
        owner,
        `mutation ($storeId: ID!) { publishTheme(storeId: $storeId) { publishedVersion } }`,
        {
          storeId,
        },
      ),
    );
    const { events } = await listAuditEvents(client, owner, accountId, {
      visibleStoreIds: null,
      limit: 5,
    });
    expect(events.slice(0, 2)).toEqual([
      expect.objectContaining({
        action: 'onlineStore.themePublished',
        category: 'onlineStore',
        details: expect.objectContaining({ version: 1 }) as unknown,
      }),
      expect.objectContaining({
        action: 'onlineStore.pagesDeleted',
        details: expect.objectContaining({ count: 2, names: ['من نحن', 'تواصل'] }) as unknown,
      }),
    ]);
  });

  it('lets a settings viewer read pages, never change them', async () => {
    const { owner, accountId, storeId } = await createCatalogStore();
    const viewer = await addMemberWithRole(owner, accountId, storeId, 'manager');
    const read = await runAs(
      viewer,
      `query ($storeId: ID!) { contentPages(storeId: $storeId) { id } }`,
      {
        storeId,
      },
    );
    expect(read.errors).toBeUndefined();
    const refused = await runAs(
      viewer,
      `mutation ($storeId: ID!) { createContentPage(storeId: $storeId, input: { title: { ar: "x" } }) { id } }`,
      { storeId },
    );
    expect(refused.errors?.[0]?.extensions['code']).toBe('FORBIDDEN');
  });
});

describe('the menus’ GraphQL fields (P3-06c)', () => {
  it('creates, reads, saves and deletes a menu, naming its links’ targets', async () => {
    const { owner, storeId } = await createCatalogStore();
    const page = readData<{ createContentPage: { id: string } }>(
      await runAs(
        owner,
        `mutation ($storeId: ID!) { createContentPage(storeId: $storeId, input: { title: { ar: "من نحن" } }) { id } }`,
        { storeId },
      ),
    ).createContentPage;
    const created = readData<{ createMenu: { id: string; targets: unknown[]; placement: string } }>(
      await runAs(
        owner,
        `mutation ($storeId: ID!, $input: MenuInput!) { createMenu(storeId: $storeId, input: $input) { id placement items targets { type id title } } }`,
        {
          storeId,
          input: {
            title: { ar: 'الرئيسية' },
            placement: 'header',
            items: [{ title: { ar: 'من نحن' }, link: { type: 'page', id: page.id } }],
          },
        },
      ),
    ).createMenu;
    expect(created).toMatchObject({
      placement: 'header',
      targets: [{ type: 'page', id: page.id, title: 'من نحن' }],
    });
    const refused = await runAs(
      owner,
      `mutation ($storeId: ID!, $id: ID!, $input: MenuInput!) { updateMenu(storeId: $storeId, id: $id, input: $input) { id } }`,
      {
        storeId,
        id: created.id,
        input: {
          title: { ar: 'الرئيسية' },
          placement: 'header',
          items: [{ title: { ar: 'x' }, link: { type: 'url', url: 'javascript:alert(1)' } }],
        },
      },
    );
    expect(refused.errors?.[0]?.extensions).toMatchObject({
      code: 'VALIDATION',
      field: 'items.0.link.url',
    });
    const listed = readData<{ menus: { id: string }[] }>(
      await runAs(owner, `query ($storeId: ID!) { menus(storeId: $storeId) { id } }`, { storeId }),
    );
    expect(listed.menus).toEqual([{ id: created.id }]);
    const deleted = readData<{ deleteMenu: boolean }>(
      await runAs(
        owner,
        `mutation ($storeId: ID!, $id: ID!) { deleteMenu(storeId: $storeId, id: $id) }`,
        {
          storeId,
          id: created.id,
        },
      ),
    );
    expect(deleted.deleteMenu).toBe(true);
  });
});

describe('the redirects’ and preferences’ GraphQL fields (P3-06d)', () => {
  it('manages redirects and imports rows with a report', async () => {
    const { owner, storeId } = await createCatalogStore();
    const created = readData<{ createRedirect: { id: string; fromPath: string; source: string } }>(
      await runAs(
        owner,
        `mutation ($storeId: ID!) { createRedirect(storeId: $storeId, input: { from: "/shop/sale/", to: "/collections/sale" }) { id fromPath source visits } }`,
        { storeId },
      ),
    ).createRedirect;
    expect(created).toMatchObject({ fromPath: '/shop/sale', source: 'manual' });
    const taken = await runAs(
      owner,
      `mutation ($storeId: ID!) { createRedirect(storeId: $storeId, input: { from: "/shop/sale", to: "/" }) { id } }`,
      { storeId },
    );
    expect(taken.errors?.[0]?.extensions).toMatchObject({ code: 'PATH_TAKEN', field: 'from' });
    const report = readData<{ importRedirects: unknown }>(
      await runAs(
        owner,
        `mutation ($storeId: ID!, $rows: [RedirectInput!]!) { importRedirects(storeId: $storeId, rows: $rows) { created updated refused { line field } } }`,
        {
          storeId,
          rows: [
            { from: '/a', to: '/' },
            { from: '/shop/sale', to: '/collections/new' },
            { from: 'bad', to: '/' },
          ],
        },
      ),
    ).importRedirects;
    expect(report).toEqual({ created: 1, updated: 1, refused: [{ line: 3, field: 'from' }] });
    const page = readData<{ redirects: { total: number } }>(
      await runAs(
        owner,
        `query ($storeId: ID!) { redirects(storeId: $storeId, search: "shop") { total } }`,
        {
          storeId,
        },
      ),
    );
    expect(page.redirects.total).toBe(1);
  });

  it('saves preferences without ever reading the password back, recording its change', async () => {
    const { userId: owner } = await createPerson({ name: 'Huda Saleh' });
    const { storeId, accountId } = await createCatalogStore(owner);
    const saved = await runAs(
      owner,
      `mutation ($storeId: ID!) { saveStorePreferences(storeId: $storeId, input: { passwordEnabled: true, password: "open-sesame", homeTitle: { ar: "ملابس" } }) { passwordEnabled passwordSet homeTitle } }`,
      { storeId },
    );
    expect(readData(saved)).toEqual({
      saveStorePreferences: {
        passwordEnabled: true,
        passwordSet: true,
        homeTitle: { ar: 'ملابس' },
      },
    });
    expect(JSON.stringify(saved)).not.toContain('open-sesame');
    // Saving the listing alone records nothing.
    readData(
      await runAs(
        owner,
        `mutation ($storeId: ID!) { saveStorePreferences(storeId: $storeId, input: { homeTitle: { ar: "كتان" } }) { passwordSet } }`,
        { storeId },
      ),
    );
    const { events } = await listAuditEvents(client, owner, accountId, {
      visibleStoreIds: null,
      limit: 5,
    });
    expect(events.filter((event) => event.action === 'onlineStore.passwordChanged')).toEqual([
      expect.objectContaining({ details: expect.objectContaining({ enabled: true }) as unknown }),
    ]);
  });

  it('saves the trackers (P3-06e), naming the running ones in the activity log', async () => {
    const { userId: owner } = await createPerson({ name: 'Huda Saleh' });
    const { storeId, accountId } = await createCatalogStore(owner);
    const saved = await runAs(
      owner,
      `mutation ($storeId: ID!) { saveStorePreferences(storeId: $storeId, input: { trackers: [{ provider: ga4, trackerId: "G-8XK2PQ4LMN", enabled: true }, { provider: tiktok, trackerId: "C4ABCDEFGH1234567890", enabled: false }] }) { trackers { provider trackerId enabled } } }`,
      { storeId },
    );
    expect(readData(saved)).toEqual({
      saveStorePreferences: {
        trackers: [
          { provider: 'ga4', trackerId: 'G-8XK2PQ4LMN', enabled: true },
          { provider: 'tiktok', trackerId: 'C4ABCDEFGH1234567890', enabled: false },
        ],
      },
    });
    const refused = await runAs(
      owner,
      `mutation ($storeId: ID!) { saveStorePreferences(storeId: $storeId, input: { trackers: [{ provider: meta, trackerId: "javascript:alert(1)", enabled: true }] }) { autoRedirect } }`,
      { storeId },
    );
    expect(refused.errors?.[0]?.extensions).toMatchObject({
      code: 'VALIDATION',
      field: 'trackers.0.trackerId',
    });
    const { events } = await listAuditEvents(client, owner, accountId, {
      visibleStoreIds: null,
      limit: 5,
    });
    expect(events.filter((event) => event.action === 'onlineStore.trackersChanged')).toEqual([
      expect.objectContaining({
        details: expect.objectContaining({
          count: 1,
          names: ['Google Analytics 4 G-8XK2PQ4LMN'],
        }) as unknown,
      }),
    ]);
  });
});
