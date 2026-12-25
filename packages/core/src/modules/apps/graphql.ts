/**
 * Apps in the admin's GraphQL schema (P5-02): screen 24's catalog with each app's installation,
 * screen 25's install, screen 108's removal and approval. Read with settings: view, changed
 * with settings: edit and recorded in the activity log by app.
 * @module apps
 */
import {
  builder,
  requireStoreArea,
  requireViewer,
  rethrowAsGraphqlError,
} from '../../graphql/builder.ts';
import { AccessLevelEnum, PermissionAreaEnum } from '../permissions/index.ts';
import { runStoreAudited } from '../stores/index.ts';
import {
  APP_CATEGORIES,
  findAppListing,
  type AppAccess,
  type AppListing,
  type AppPlan,
} from './catalog.ts';
import {
  approveStoreAppAccess,
  addStoreApp,
  listStoreApps,
  removeStoreApp,
  type StoreAppInstallation,
  type StoreAppRecord,
} from './installs.ts';

const AppCategoryEnum = builder.enumType('AppCategory', { values: APP_CATEGORIES });

const AppAccessType = builder.objectRef<AppAccess>('AppAccess').implement({
  description: 'One thing an app asks of a store: an area of its data, read or changed.',
  fields: (t) => ({
    area: t.expose('area', { type: PermissionAreaEnum }),
    level: t.expose('level', { type: AccessLevelEnum }),
  }),
});

const AppPlanType = builder.objectRef<AppPlan>('AppPlan').implement({
  description: 'A plan of an app, priced on the store’s bill.',
  fields: (t) => ({
    id: t.exposeID('id'),
    monthlyPriceUsd: t.exposeFloat('monthlyPriceUsd'),
  }),
});

const AppListingType = builder.objectRef<AppListing>('AppListing').implement({
  description: 'An app of the App Store (screen 24); its descriptions are the admin’s.',
  fields: (t) => ({
    id: t.exposeID('id'),
    name: t.exposeString('name'),
    category: t.expose('category', { type: AppCategoryEnum }),
    access: t.field({ type: [AppAccessType], resolve: (app) => [...app.access] }),
    plans: t.field({ type: [AppPlanType], resolve: (app) => [...app.plans] }),
  }),
});

const AppInstallationType = builder.objectRef<StoreAppInstallation>('AppInstallation').implement({
  description: 'An app installed in the store, with the access its owner approved.',
  fields: (t) => ({
    appId: t.exposeID('appId'),
    planId: t.exposeID('planId'),
    grantedAccess: t.field({
      type: [AppAccessType],
      resolve: (installation) => [...installation.grantedAccess],
    }),
    missingAccess: t.field({
      type: [AppAccessType],
      description: 'What the app asks for now beyond the approval (screen 108).',
      resolve: (installation) => [...installation.missingAccess],
    }),
    installedAt: t.expose('installedAt', { type: 'DateTime' }),
    accessApprovedAt: t.expose('accessApprovedAt', { type: 'DateTime', nullable: true }),
  }),
});

const StoreAppType = builder.objectRef<StoreAppRecord>('StoreApp').implement({
  description: 'An app of the catalog with its installation in the store, if any.',
  fields: (t) => ({
    listing: t.field({ type: AppListingType, resolve: (app) => app.listing }),
    installation: t.field({
      type: AppInstallationType,
      nullable: true,
      resolve: (app) => app.installation,
    }),
  }),
});

/**
 * Adds the apps query and mutations to the schema.
 *
 * @returns Nothing.
 */
export function registerAppsGraphql(): void {
  const writeScope = requireStoreArea('settings', 'edit');
  builder.queryFields((t) => ({
    storeApps: t.field({
      type: [StoreAppType],
      description: 'The App Store’s apps with their installation in the store (24, 108).',
      authScopes: requireStoreArea('settings', 'view'),
      args: { storeId: t.arg.id({ required: true }) },
      resolve: (_root, { storeId }, context) =>
        listStoreApps(context.database, requireViewer(context).viewer.userId, storeId).catch(
          rethrowAsGraphqlError,
        ),
    }),
  }));
  builder.mutationFields((t) => ({
    installApp: t.field({
      type: AppInstallationType,
      description: 'Installs an app on one of its plans, approving what it asks for now (25).',
      authScopes: writeScope,
      args: {
        storeId: t.arg.id({ required: true }),
        appId: t.arg.id({ required: true }),
        planId: t.arg.id({ required: true }),
      },
      resolve: (_root, { storeId, appId, planId }, context) =>
        runStoreAudited(
          context,
          storeId,
          (database, userId) => addStoreApp(database, userId, storeId, appId, planId),
          (installation) => ({
            action: 'store.appInstalled',
            details: { app: findAppListing(installation.appId)?.name ?? installation.appId },
          }),
        ),
    }),
    uninstallApp: t.field({
      type: 'ID',
      description: 'Removes an app from the store; answers its id.',
      authScopes: writeScope,
      args: { storeId: t.arg.id({ required: true }), appId: t.arg.id({ required: true }) },
      resolve: async (_root, { storeId, appId }, context) =>
        (
          await runStoreAudited(
            context,
            storeId,
            (database, userId) => removeStoreApp(database, userId, storeId, appId),
            (installation) => ({
              action: 'store.appUninstalled',
              details: { app: findAppListing(installation.appId)?.name ?? installation.appId },
            }),
          )
        ).appId,
    }),
    approveAppAccess: t.field({
      type: AppInstallationType,
      description: 'Approves what an installed app asks for now (108).',
      authScopes: writeScope,
      args: { storeId: t.arg.id({ required: true }), appId: t.arg.id({ required: true }) },
      resolve: (_root, { storeId, appId }, context) =>
        runStoreAudited(
          context,
          storeId,
          (database, userId) => approveStoreAppAccess(database, userId, storeId, appId),
          (installation) => ({
            action: 'store.appAccessApproved',
            details: { app: findAppListing(installation.appId)?.name ?? installation.appId },
          }),
        ),
    }),
  }));
}
