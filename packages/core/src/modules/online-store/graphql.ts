/**
 * The online store's part of the admin GraphQL API (P3-06a): the theme draft the editor
 * (19) edits, its published versions, saving and publishing (recorded in the activity log),
 * and a preview of the draft for the editor's frame (ADR-0022); content pages are added by
 * `registerContentPageGraphql` (P3-06b), menus by `registerMenuGraphql` (P3-06c), redirects and preferences by
 * `registerStoreSettingsGraphql` (P3-06d). Theme settings belong to the
 * `onlineStore` area (P3-10).
 * @module online-store
 */
import {
  builder,
  requireStoreArea,
  requireViewer,
  rethrowAsGraphqlError,
} from '../../graphql/builder.ts';
import { MediaImageType } from '../catalog/index.ts';
import { listUserProfiles } from '../identity/index.ts';
import { runStoreAudited } from '../stores/index.ts';
import { registerContentPageGraphql } from './content-pages-graphql.ts';
import { registerMenuGraphql } from './menus-graphql.ts';
import { connectOnlineStoreToCatalog } from './redirects.ts';
import { registerStoreSettingsGraphql } from './redirects-graphql.ts';
import {
  createThemePreview,
  listThemeVersions,
  publishTheme,
  readThemeDraft,
  saveThemeDraft,
  type ThemeDraft,
  type ThemeVersionSummary,
} from './themes.ts';

const ThemeDraftType = builder.objectRef<ThemeDraft>('ThemeDraft').implement({
  description: 'The store’s theme draft (screens 93 and 19): what the editor changes.',
  fields: (t) => ({
    settings: t.field({
      type: 'JSON',
      description:
        'The settings as saved: accent, announcement, hero, values, story, featured, footer; texts by language, images by id.',
      resolve: (draft) => draft.settings,
    }),
    images: t.field({
      type: [MediaImageType],
      description: 'The ready images the settings use.',
      resolve: (draft) => draft.images,
    }),
    updatedAt: t.field({ type: 'DateTime', nullable: true, resolve: (draft) => draft.updatedAt }),
    publishedVersion: t.int({ nullable: true, resolve: (draft) => draft.publishedVersion }),
    unpublishedChanges: t.exposeBoolean('unpublishedChanges'),
  }),
});

const ThemeVersionType = builder
  .objectRef<ThemeVersionSummary & { readonly publishedByName: string | null }>('ThemeVersion')
  .implement({
    description: 'A published version of the store’s theme.',
    fields: (t) => ({
      version: t.exposeInt('version'),
      publishedAt: t.field({ type: 'DateTime', resolve: (entry) => entry.publishedAt }),
      publishedBy: t.string({
        nullable: true,
        description: 'Who published it, by name; null when no longer known.',
        resolve: (entry) => entry.publishedByName,
      }),
    }),
  });

const ThemePreviewType = builder
  .objectRef<{ readonly token: string; readonly expiresAt: Date }>('ThemePreview')
  .implement({
    description:
      'A preview of the draft: open the storefront with `?preview_theme=<token>` (ADR-0022).',
    fields: (t) => ({
      token: t.exposeString('token'),
      expiresAt: t.field({ type: 'DateTime', resolve: (preview) => preview.expiresAt }),
    }),
  });

/**
 * Registers the online store's types and fields on the shared builder.
 *
 * @returns Nothing; the schema is built once by `createGraphqlSchema`.
 * @see createGraphqlSchema - where it is called.
 */
export function registerOnlineStoreGraphql(): void {
  registerContentPageGraphql();
  registerMenuGraphql();
  registerStoreSettingsGraphql();
  // A product's changed address redirects (P3-06d).
  connectOnlineStoreToCatalog();
  builder.queryFields((t) => ({
    themeDraft: t.field({
      type: ThemeDraftType,
      authScopes: requireStoreArea('onlineStore', 'view'),
      args: { storeId: t.arg.id({ required: true }) },
      resolve: (_root, { storeId }, context) => {
        const signedIn = requireViewer(context);
        return readThemeDraft(signedIn.database, signedIn.viewer.userId, storeId).catch(
          rethrowAsGraphqlError,
        );
      },
    }),
    themeVersions: t.field({
      type: [ThemeVersionType],
      description: 'The newest published versions, newest first.',
      authScopes: requireStoreArea('onlineStore', 'view'),
      args: { storeId: t.arg.id({ required: true }) },
      resolve: async (_root, { storeId }, context) => {
        const signedIn = requireViewer(context);
        const versions = await listThemeVersions(
          signedIn.database,
          signedIn.viewer.userId,
          storeId,
        ).catch(rethrowAsGraphqlError);
        const people = await listUserProfiles(
          signedIn.database.db,
          versions.flatMap((entry) => (entry.publishedBy ? [entry.publishedBy] : [])),
        );
        const names = new Map(people.map((person) => [person.userId, person.name]));
        return versions.map((entry) => ({
          ...entry,
          publishedByName: entry.publishedBy ? (names.get(entry.publishedBy) ?? null) : null,
        }));
      },
    }),
  }));
  builder.mutationFields((t) => ({
    saveThemeDraft: t.field({
      type: ThemeDraftType,
      description: 'Saves the draft; the storefront changes only when it is published.',
      authScopes: requireStoreArea('onlineStore', 'edit'),
      args: {
        storeId: t.arg.id({ required: true }),
        settings: t.arg({ type: 'JSON', required: true }),
      },
      resolve: (_root, { storeId, settings }, context) => {
        const signedIn = requireViewer(context);
        return saveThemeDraft(signedIn.database, signedIn.viewer.userId, storeId, settings).catch(
          rethrowAsGraphqlError,
        );
      },
    }),
    publishTheme: t.field({
      type: ThemeDraftType,
      description: 'Publishes the draft as the next version; returns the draft after it.',
      authScopes: requireStoreArea('onlineStore', 'edit'),
      args: { storeId: t.arg.id({ required: true }) },
      resolve: async (_root, { storeId }, context) => {
        const signedIn = requireViewer(context);
        // Publishing changes what every shopper sees: recorded in the activity log (P3-06b).
        await runStoreAudited(
          context,
          storeId,
          (client, userId) => publishTheme(client, userId, storeId),
          ({ version }) => ({ action: 'onlineStore.themePublished', details: { version } }),
        );
        return readThemeDraft(signedIn.database, signedIn.viewer.userId, storeId).catch(
          rethrowAsGraphqlError,
        );
      },
    }),
    createThemePreview: t.field({
      type: ThemePreviewType,
      description: 'A 30-minute preview of the draft for the editor’s frame.',
      authScopes: requireStoreArea('onlineStore', 'view'),
      args: { storeId: t.arg.id({ required: true }) },
      resolve: (_root, { storeId }, context) => {
        const signedIn = requireViewer(context);
        return createThemePreview(
          signedIn.database,
          context.themePreviewKey,
          signedIn.viewer.userId,
          storeId,
        ).catch(rethrowAsGraphqlError);
      },
    }),
  }));
}
