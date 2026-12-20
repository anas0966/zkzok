/**
 * Redirects and the online store's preferences in the admin GraphQL API (P3-06d, screens 97
 * and 98). A password change, or turning protection on or off, and a change of the store's
 * trackers (P3-06e) are recorded in the activity log, as are deleting and importing redirects
 * (P3-10). Both belong to the `onlineStore` area (P3-10).
 * @module online-store
 */
import {
  builder,
  requireStoreArea,
  requireViewer,
  rethrowAsGraphqlError,
} from '../../graphql/builder.ts';
import { buildAuditNameList } from '../audit/index.ts';
import { MediaImageType } from '../catalog/index.ts';
import { runStoreAudited, type StoreAuditEntry } from '../stores/index.ts';
import {
  readStorePreferences,
  saveStorePreferences,
  type StorePreferences,
} from './preferences.ts';
import { REDIRECT_SOURCES, type StorePreferencesInput } from './redirect-rules.ts';
import type { StoreTracker } from './schema.ts';
import { TRACKER_NAMES, TRACKER_PROVIDERS } from './tracker-rules.ts';
import {
  createRedirect,
  deleteRedirects,
  importRedirects,
  listRedirects,
  updateRedirect,
  type Redirect,
  type RedirectImportReport,
} from './redirects.ts';

const RedirectSourceEnum = builder.enumType('RedirectSource', {
  description: 'Where a redirect came from: by hand, a CSV import, or a changed address.',
  values: REDIRECT_SOURCES,
});

const RedirectType = builder.objectRef<Redirect>('Redirect').implement({
  description: 'A redirect of the store (screen 97), followed when no page answers its path.',
  fields: (t) => ({
    id: t.exposeID('id'),
    fromPath: t.exposeString('fromPath', { description: 'The old path, normalized.' }),
    toPath: t.exposeString('toPath', { description: 'A path of the store or an address.' }),
    source: t.field({ type: RedirectSourceEnum, resolve: (redirect) => redirect.source }),
    visits: t.exposeInt('visits', { description: 'Times followed in the last 30 days.' }),
    createdAt: t.field({ type: 'DateTime', resolve: (redirect) => redirect.createdAt }),
  }),
});

const RedirectPageType = builder
  .objectRef<{ items: Redirect[]; total: number; page: number; pageSize: number }>('RedirectPage')
  .implement({
    fields: (t) => ({
      items: t.field({ type: [RedirectType], resolve: (page) => page.items }),
      total: t.exposeInt('total'),
      page: t.exposeInt('page'),
      pageSize: t.exposeInt('pageSize'),
    }),
  });

const RedirectRefusalType = builder
  .objectRef<{ readonly line: number; readonly field: string }>('RedirectRefusal')
  .implement({
    description: 'A row an import refused: its line (from 1) and the field at fault.',
    fields: (t) => ({ line: t.exposeInt('line'), field: t.exposeString('field') }),
  });

const RedirectImportReportType = builder
  .objectRef<RedirectImportReport>('RedirectImportReport')
  .implement({
    fields: (t) => ({
      created: t.exposeInt('created'),
      updated: t.exposeInt('updated', { description: 'Known paths given a new target.' }),
      refused: t.field({ type: [RedirectRefusalType], resolve: (report) => report.refused }),
    }),
  });

const RedirectInputType = builder.inputType('RedirectInput', {
  fields: (t) => ({
    from: t.string({ required: true, description: 'The old path (`/shop/summer-sale`).' }),
    to: t.string({ required: true, description: 'A path of the store or an address.' }),
  }),
});

const TrackerProviderType = builder.enumType('TrackerProvider', {
  description: 'A tracker a store may add (ADR-0024).',
  values: TRACKER_PROVIDERS,
});

const StoreTrackerType = builder.objectRef<StoreTracker>('StoreTracker').implement({
  description: 'A tracker of the store: it runs in the store only after the shopper agrees.',
  fields: (t) => ({
    provider: t.field({ type: TrackerProviderType, resolve: (tracker) => tracker.provider }),
    trackerId: t.exposeString('trackerId', { description: 'The id in the tracker’s own format.' }),
    enabled: t.exposeBoolean('enabled'),
  }),
});

const StoreTrackerInputType = builder.inputType('StoreTrackerInput', {
  fields: (t) => ({
    provider: t.field({ type: TrackerProviderType, required: true }),
    trackerId: t.string({ required: true }),
    enabled: t.boolean({ required: true }),
  }),
});

const StorePreferencesType = builder.objectRef<StorePreferences>('StorePreferences').implement({
  description: 'The online store’s preferences (screen 98). The password itself is never read.',
  fields: (t) => ({
    homeTitle: t.field({ type: 'JSON', resolve: (preferences) => preferences.homeTitle }),
    homeDescription: t.field({
      type: 'JSON',
      resolve: (preferences) => preferences.homeDescription,
    }),
    shareImage: t.field({
      type: MediaImageType,
      nullable: true,
      resolve: (preferences) => preferences.shareImage,
    }),
    passwordEnabled: t.exposeBoolean('passwordEnabled'),
    passwordSet: t.exposeBoolean('passwordSet', {
      description: 'Whether a password was ever set.',
    }),
    passwordMessage: t.field({
      type: 'JSON',
      resolve: (preferences) => preferences.passwordMessage,
    }),
    autoRedirect: t.exposeBoolean('autoRedirect'),
    trackers: t.field({
      type: [StoreTrackerType],
      resolve: (preferences) => preferences.trackers,
    }),
  }),
});

const StorePreferencesInputType = builder.inputType('StorePreferencesInput', {
  description: 'What changes; a field left out keeps its value.',
  fields: (t) => ({
    homeTitle: t.field({ type: 'JSON' }),
    homeDescription: t.field({ type: 'JSON' }),
    shareImageId: t.id({ description: 'An image of the store; null removes it.' }),
    passwordEnabled: t.boolean(),
    password: t.string({ description: 'A new password (8 to 100 characters).' }),
    passwordMessage: t.field({ type: 'JSON' }),
    autoRedirect: t.boolean(),
    trackers: t.field({
      type: [StoreTrackerInputType],
      description: 'The whole list of trackers, each once; left out, it stays.',
    }),
  }),
});

/**
 * Turns the GraphQL input into the service's: absent fields stay absent, a null image removes
 * it, and the texts by language go as sent for the service to check.
 *
 * @param input - As GraphQL parsed it.
 * @returns The service's input.
 */
function convertPreferencesInput(
  input: typeof StorePreferencesInputType.$inferInput,
): StorePreferencesInput {
  const readTexts = (value: unknown) => value as StorePreferencesInput['homeTitle'];
  return {
    ...(input.homeTitle == null ? {} : { homeTitle: readTexts(input.homeTitle) }),
    ...(input.homeDescription == null ? {} : { homeDescription: readTexts(input.homeDescription) }),
    ...(input.shareImageId === undefined ? {} : { shareImageId: input.shareImageId }),
    ...(input.passwordEnabled == null ? {} : { passwordEnabled: input.passwordEnabled }),
    ...(input.password == null ? {} : { password: input.password }),
    ...(input.passwordMessage == null ? {} : { passwordMessage: readTexts(input.passwordMessage) }),
    ...(input.autoRedirect == null ? {} : { autoRedirect: input.autoRedirect }),
    ...(input.trackers == null ? {} : { trackers: input.trackers }),
  };
}

/**
 * Describes what a preferences save records: the password (set, changed, turned on or off)
 * and the trackers (which now run), each only when it changed.
 *
 * @param before - The preferences before the save.
 * @param after - The preferences after it.
 * @param passwordTyped - Whether a new password was sent.
 * @returns The entries, possibly none.
 */
function describePreferencesChange(
  before: StorePreferences,
  after: StorePreferences,
  passwordTyped: boolean,
): StoreAuditEntry[] {
  const listRunning = (preferences: StorePreferences) =>
    preferences.trackers
      .filter((tracker) => tracker.enabled)
      .map((tracker) => `${TRACKER_NAMES[tracker.provider]} ${tracker.trackerId}`);
  const running = listRunning(after);
  return [
    ...(passwordTyped || after.passwordEnabled !== before.passwordEnabled
      ? [
          {
            action: 'onlineStore.passwordChanged' as const,
            details: { enabled: after.passwordEnabled },
          },
        ]
      : []),
    ...(JSON.stringify(before.trackers) === JSON.stringify(after.trackers)
      ? []
      : [{ action: 'onlineStore.trackersChanged' as const, details: buildAuditNameList(running) }]),
  ];
}

/**
 * Adds the redirect and preferences queries and mutations to the schema.
 *
 * @see registerOnlineStoreGraphql - its caller.
 */
export function registerStoreSettingsGraphql(): void {
  const readScope = requireStoreArea('onlineStore', 'view');
  const writeScope = requireStoreArea('onlineStore', 'edit');
  builder.queryFields((t) => ({
    redirects: t.field({
      type: RedirectPageType,
      description: 'The store’s redirects, newest first, 50 a page (screen 97).',
      authScopes: readScope,
      args: {
        storeId: t.arg.id({ required: true }),
        search: t.arg.string(),
        page: t.arg.int(),
      },
      resolve: (_root, { storeId, search, page }, context) => {
        const signedIn = requireViewer(context);
        return listRedirects(signedIn.database, signedIn.viewer.userId, storeId, {
          ...(search ? { search } : {}),
          ...(page ? { page } : {}),
        }).catch(rethrowAsGraphqlError);
      },
    }),
    storePreferences: t.field({
      type: StorePreferencesType,
      description: 'The online store’s preferences (screen 98).',
      authScopes: readScope,
      args: { storeId: t.arg.id({ required: true }) },
      resolve: (_root, { storeId }, context) => {
        const signedIn = requireViewer(context);
        return readStorePreferences(signedIn.database, signedIn.viewer.userId, storeId).catch(
          rethrowAsGraphqlError,
        );
      },
    }),
  }));
  builder.mutationFields((t) => ({
    createRedirect: t.field({
      type: RedirectType,
      description: 'Creates a redirect; a taken old path is refused (`PATH_TAKEN`).',
      authScopes: writeScope,
      args: {
        storeId: t.arg.id({ required: true }),
        input: t.arg({ type: RedirectInputType, required: true }),
      },
      resolve: (_root, { storeId, input }, context) => {
        const signedIn = requireViewer(context);
        return createRedirect(signedIn.database, signedIn.viewer.userId, storeId, input).catch(
          rethrowAsGraphqlError,
        );
      },
    }),
    updateRedirect: t.field({
      type: RedirectType,
      description: 'Saves a redirect’s old path and target.',
      authScopes: writeScope,
      args: {
        storeId: t.arg.id({ required: true }),
        id: t.arg.id({ required: true }),
        input: t.arg({ type: RedirectInputType, required: true }),
      },
      resolve: (_root, { storeId, id, input }, context) => {
        const signedIn = requireViewer(context);
        return updateRedirect(signedIn.database, signedIn.viewer.userId, storeId, id, input).catch(
          rethrowAsGraphqlError,
        );
      },
    }),
    deleteRedirects: t.int({
      description: 'Deletes redirects; returns how many. Recorded in the activity log.',
      authScopes: writeScope,
      args: { storeId: t.arg.id({ required: true }), ids: t.arg.idList({ required: true }) },
      resolve: (_root, { storeId, ids }, context) =>
        runStoreAudited(
          context,
          storeId,
          (client, userId) => deleteRedirects(client, userId, storeId, ids),
          (count) =>
            count === 0 ? null : { action: 'onlineStore.redirectsDeleted', details: { count } },
        ),
    }),
    importRedirects: t.field({
      type: RedirectImportReportType,
      description:
        'Imports a CSV’s rows (up to 1,000): new paths added, known ones updated. Recorded in the activity log.',
      authScopes: writeScope,
      args: {
        storeId: t.arg.id({ required: true }),
        rows: t.arg({ type: [RedirectInputType], required: true }),
      },
      resolve: (_root, { storeId, rows }, context) =>
        runStoreAudited(
          context,
          storeId,
          (client, userId) => importRedirects(client, userId, storeId, rows),
          (report) =>
            report.created + report.updated === 0
              ? null
              : {
                  action: 'onlineStore.redirectsImported',
                  details: {
                    created: report.created,
                    updated: report.updated,
                    refused: report.refused.length,
                  },
                },
        ),
    }),
    saveStorePreferences: t.field({
      type: StorePreferencesType,
      description:
        'Saves the preferences; a password or trackers change is recorded in the activity log.',
      authScopes: writeScope,
      args: {
        storeId: t.arg.id({ required: true }),
        input: t.arg({ type: StorePreferencesInputType, required: true }),
      },
      resolve: async (_root, { storeId, input }, context) => {
        const signedIn = requireViewer(context);
        const before = await readStorePreferences(
          signedIn.database,
          signedIn.viewer.userId,
          storeId,
        ).catch(rethrowAsGraphqlError);
        return runStoreAudited(
          context,
          storeId,
          (client, userId) =>
            saveStorePreferences(client, userId, storeId, convertPreferencesInput(input)),
          (after) => describePreferencesChange(before, after, input.password != null),
        );
      },
    }),
  }));
}
