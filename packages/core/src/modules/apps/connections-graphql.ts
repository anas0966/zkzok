/**
 * Apps' connections in the admin's GraphQL schema (P5-06, ADR-0032): what an app asks for, the
 * store's connections of a kind (settings: view), and connecting, checking and disconnecting
 * one (settings: edit, audited without keys). The keys never come back.
 * @module apps
 */
import { APP_MODES } from '@zkzok/app-sdk/connections';
import {
  builder,
  requireStoreArea,
  requireViewer,
  rethrowAsGraphqlError,
  type GraphqlContext,
} from '../../graphql/builder.ts';
import { runStoreAudited } from '../stores/index.ts';
import { APP_CATEGORIES, APP_CONNECTION_STATUSES, findAppListing } from './catalog.ts';
import {
  checkAppConnection,
  connectApp,
  disconnectApp,
  listAppConnections,
  readAppConnection,
  type AppConnectionDependencies,
  type AppConnectionView,
} from './connections.ts';

/** An app's mode, shared by the payouts page's reads (P5-07). */
export const AppModeEnum = builder.enumType('AppMode', { values: APP_MODES });

const AppConnectionCategoryEnum = builder.enumType('AppConnectionCategory', {
  values: APP_CATEGORIES,
});

const AppConnectionStatusEnum = builder.enumType('AppConnectionStatus', {
  values: APP_CONNECTION_STATUSES,
});

const AppEventType = builder
  .objectRef<{ readonly type: string; readonly receivedAt: Date }>('AppEvent')
  .implement({
    description: 'An event the provider sent the store.',
    fields: (t) => ({
      type: t.exposeString('type'),
      receivedAt: t.expose('receivedAt', { type: 'DateTime' }),
    }),
  });

export const AppConnectionType = builder.objectRef<AppConnectionView>('AppConnection').implement({
  description: 'A store’s connection to an app (25b); its keys never come back.',
  fields: (t) => ({
    appId: t.exposeID('appId'),
    category: t.expose('category', { type: AppConnectionCategoryEnum }),
    mode: t.expose('mode', { type: AppModeEnum }),
    status: t.expose('status', { type: AppConnectionStatusEnum }),
    problem: t.exposeString('problem', {
      nullable: true,
      description: 'Why the last check failed: `invalid` or `modeMismatch`.',
    }),
    secretHint: t.exposeString('secretHint', {
      description: 'The secret key’s last 4 characters.',
    }),
    publicKey: t.exposeString('publicKey', { nullable: true }),
    webhookUrl: t.exposeString('webhookUrl'),
    lastEvent: t.field({
      type: AppEventType,
      nullable: true,
      resolve: (connection) => connection.lastEvent,
    }),
    checkedAt: t.expose('checkedAt', { type: 'DateTime' }),
    currencies: t.exposeStringList('currencies'),
    connectedAt: t.expose('connectedAt', { type: 'DateTime' }),
  }),
});

/** What an app asks the merchant for, before it is connected. */
interface AppSetup {
  readonly fields: readonly { readonly name: string; readonly secret: boolean }[];
  readonly currencies: readonly string[];
}

const AppSetupType = builder.objectRef<AppSetup>('AppSetup').implement({
  description: 'An app’s key fields and the currencies it works in (25b).',
  fields: (t) => ({
    fields: t.field({
      type: [
        builder.objectRef<AppSetup['fields'][number]>('AppCredentialField').implement({
          fields: (f) => ({ name: f.exposeString('name'), secret: f.exposeBoolean('secret') }),
        }),
      ],
      resolve: (setup) => [...setup.fields],
    }),
    currencies: t.field({ type: ['String'], resolve: (setup) => [...setup.currencies] }),
  }),
});

const AppCredentialInput = builder.inputType('AppCredentialInput', {
  description: 'One key the app asks for, by its field name.',
  fields: (t) => ({
    name: t.string({ required: true }),
    value: t.string({ required: true }),
  }),
});

/**
 * The connections' dependencies of one request: every connectable app's connector (payment,
 * shipping and messaging apps).
 *
 * @param context - The request context.
 * @returns The database, connectors, cipher and webhook origin.
 */
export function readAppConnectionDependencies(context: GraphqlContext): AppConnectionDependencies {
  return {
    database: context.database,
    cipher: context.cipher,
    connectors: (appId) =>
      context.paymentApps.apps(appId) ??
      context.shippingApps.carriers(appId) ??
      (appId === 'whatsapp' ? context.messagingApps.whatsapp.connector : null),
    webhookBaseUrl: context.paymentApps.webhookBaseUrl,
  };
}

/**
 * Adds the store's app connections: what an app asks for and the connections of a kind
 * (settings: view), and connecting, checking and disconnecting (settings: edit).
 *
 * @returns Nothing.
 * @see connectApp - connecting.
 */
export function registerAppConnectionsGraphql(): void {
  const readScope = requireStoreArea('settings', 'view');
  const writeScope = requireStoreArea('settings', 'edit');
  builder.queryFields((t) => ({
    appConnections: t.field({
      type: [AppConnectionType],
      description: 'The store’s connected apps of a kind (40, 42).',
      authScopes: readScope,
      args: {
        storeId: t.arg.id({ required: true }),
        category: t.arg({ type: AppConnectionCategoryEnum, required: true }),
      },
      resolve: (_root, { storeId, category }, context) =>
        listAppConnections(
          readAppConnectionDependencies(context),
          requireViewer(context).viewer.userId,
          storeId,
          category,
        ).catch(rethrowAsGraphqlError),
    }),
    appSetup: t.field({
      type: AppSetupType,
      nullable: true,
      description: 'What an app asks for; null for an app that is not connected by keys.',
      authScopes: readScope,
      args: { storeId: t.arg.id({ required: true }), appId: t.arg.id({ required: true }) },
      resolve: (_root, { appId }, context) => {
        const connector = readAppConnectionDependencies(context).connectors(appId);
        return connector
          ? { fields: connector.credentialFields, currencies: connector.currencies }
          : null;
      },
    }),
    appConnection: t.field({
      type: AppConnectionType,
      nullable: true,
      description: 'An app’s connection, or null before it is connected (25b).',
      authScopes: readScope,
      args: { storeId: t.arg.id({ required: true }), appId: t.arg.id({ required: true }) },
      resolve: (_root, { storeId, appId }, context) =>
        readAppConnection(
          readAppConnectionDependencies(context),
          requireViewer(context).viewer.userId,
          storeId,
          appId,
        ).catch(rethrowAsGraphqlError),
    }),
  }));
  builder.mutationFields((t) => ({
    connectApp: t.field({
      type: AppConnectionType,
      description: 'Checks the merchant’s keys with the provider, then connects the app.',
      authScopes: writeScope,
      args: {
        storeId: t.arg.id({ required: true }),
        appId: t.arg.id({ required: true }),
        mode: t.arg({ type: AppModeEnum, required: true }),
        credentials: t.arg({ type: [AppCredentialInput], required: true }),
      },
      resolve: (_root, { storeId, appId, mode, credentials }, context) =>
        runStoreAudited(
          context,
          storeId,
          (database, userId) =>
            connectApp(
              { ...readAppConnectionDependencies(context), database },
              userId,
              storeId,
              appId,
              {
                mode,
                credentials: Object.fromEntries(
                  credentials.slice(0, 10).map((credential) => [credential.name, credential.value]),
                ),
              },
            ),
          (connection) => ({
            action: 'store.appConnected',
            details: { app: findAppListing(connection.appId)?.name ?? connection.appId, mode },
          }),
        ),
    }),
    checkAppConnection: t.field({
      type: AppConnectionType,
      description: 'Checks a connected app’s keys with the provider again; a refusal is logged.',
      authScopes: writeScope,
      args: { storeId: t.arg.id({ required: true }), appId: t.arg.id({ required: true }) },
      resolve: (_root, { storeId, appId }, context) =>
        runStoreAudited(
          context,
          storeId,
          (database, userId) =>
            checkAppConnection(
              { ...readAppConnectionDependencies(context), database },
              userId,
              storeId,
              appId,
            ),
          // A check the provider refuses is in the log (P5-14); a passing one changes nothing.
          (connection) =>
            connection.problem
              ? {
                  action: 'apps.connectionFailed',
                  details: {
                    app: findAppListing(connection.appId)?.name ?? connection.appId,
                    problem: connection.problem,
                  },
                }
              : null,
        ),
    }),
    disconnectApp: t.field({
      type: 'ID',
      description: 'Disconnects an app: its keys are deleted; answers its id.',
      authScopes: writeScope,
      args: { storeId: t.arg.id({ required: true }), appId: t.arg.id({ required: true }) },
      resolve: (_root, { storeId, appId }, context) =>
        runStoreAudited(
          context,
          storeId,
          (database, userId) =>
            disconnectApp(
              { ...readAppConnectionDependencies(context), database },
              userId,
              storeId,
              appId,
            ),
          (disconnected) => ({
            action: 'store.appDisconnected',
            details: { app: findAppListing(disconnected)?.name ?? disconnected },
          }),
        ),
    }),
  }));
}
