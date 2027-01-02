/**
 * The Pothos schema builder for the admin GraphQL API (ADR-0013): request context, the
 * `signedIn` scope, and the shared scalars. Modules add their types to this builder.
 * @module graphql
 */
import type { BillingGateway, BillingNotifier } from '../billing-gateway.ts';
import type { FieldCipher } from '../field-cipher.ts';
import type { DomainServices } from '../modules/domains/checks.ts';
import type { PaymentAppRegistry } from '../modules/payments/catalog.ts';
import type { ShippingAppRegistry } from '../modules/shipping/registry.ts';
import type { ProductSearch } from '../product-search.ts';
import type { WhatsappSetup } from '../modules/notifications/whatsapp-connector.ts';
import SchemaBuilder from '@pothos/core';
import ScopeAuthPlugin from '@pothos/plugin-scope-auth';
import type { DatabaseClient } from '@zkzok/db';
import { GraphQLError } from 'graphql';
import { ServiceError } from '../errors.ts';
import type { SignedInUser } from '../modules/identity/index.ts';
import type { Mailer } from '../modules/mail/index.ts';
// Media's contracts only (no module code), so the media services can be in the context
// without the builder importing a module that imports the builder.
import type { MediaUrlBuilder } from '../modules/media/delivery.ts';
import type { JobStarter } from '../modules/jobs/starter.ts';
import type { MediaStorage } from '../modules/media/storage.ts';
import type { IdentityVerifier } from '../modules/verification/identity.ts';
import {
  hasAreaAccess,
  type PermissionArea,
  type PermissionAreas,
  type PermissionSet,
  type RequiredAccess,
} from '../modules/permissions/catalog.ts';

/** A rate-limit decision (the API counts in Valkey). */
export interface GraphqlRateLimitDecision {
  readonly allowed: boolean;
}

/**
 * An account with the person's standing in it, as the access evaluator reads it (P2-01).
 * The accounts module's `AccountSummary` has this shape; declared here so the builder
 * imports no module.
 */
export interface GraphqlAccountStanding {
  readonly id: string;
  readonly name: string;
  /** Their role there (`owner`, `admin`, …). */
  readonly role: string;
  /** Whether the account requires two-factor sign-in. */
  readonly twoFactorRequired: boolean;
}

/**
 * Evaluates the signed-in person's permissions for one request (from the permissions
 * module, injected by the API so the builder imports no module).
 */
export interface GraphqlAccessEvaluator {
  /**
   * Access in a store, or `null` when the store is not theirs to see.
   *
   * @param storeId - The store.
   * @returns Their permissions there, whether they own it, and their role's limits.
   */
  store(storeId: string): Promise<{
    readonly permissions: PermissionSet;
    readonly isOwner?: boolean;
    readonly limits?: { readonly hideCustomerContact: boolean };
  } | null>;
  /**
   * Access across an account, or `null` when not a member.
   *
   * @param accountId - The account.
   * @returns Their permissions there.
   */
  account(accountId: string): Promise<{ readonly permissions: PermissionSet } | null>;
  /**
   * The person's accounts with their standing, read once per request (P2-01).
   *
   * @returns The accounts, oldest membership first.
   */
  accounts(): Promise<readonly GraphqlAccountStanding[]>;
}

/** What a field needs in a store or account (scopes `storeAccess` and `accountAccess`). */
export interface ScopedAccess {
  readonly id: string;
  /** The area, or areas any of which is enough. */
  readonly area: PermissionAreas;
  readonly access: RequiredAccess;
}

/** What every resolver can reach for one request. */
export interface GraphqlContext {
  /** Who is signed in, or `null`. */
  readonly viewer: SignedInUser | null;
  /** Their permissions; `null` when nobody is signed in. */
  readonly access: GraphqlAccessEvaluator | null;
  /** Database client (app role); services open tenant contexts themselves. */
  readonly database: DatabaseClient;
  /** Root domain of store addresses, e.g. `zkzok.com` (`<subdomain>.zkzok.com`). */
  readonly storefrontDomain: string;
  /**
   * A store's storefront address from its subdomain (`https://{subdomain}.{domain}` in
   * production, the local Worker in development), P3-06a.
   */
  readonly buildStorefrontUrl: (subdomain: string) => string;
  /** The key theme previews are signed with (ADR-0022). */
  readonly themePreviewKey: Buffer;
  /** DNS, the SSL provider and the routing targets of stores' own domains (P3-08a). */
  readonly domains: DomainServices;
  /** Seals field values such as a store's IBAN (P4-03b). */
  readonly cipher: FieldCipher;
  /** The payment apps' connectors and the stores' webhook origin (P5-06). */
  readonly paymentApps: {
    readonly apps: PaymentAppRegistry;
    readonly webhookBaseUrl: string;
  };
  /** The shipping apps' connectors (P5-08): the simulator's until their adapters (P5-09). */
  readonly shippingApps: { readonly carriers: ShippingAppRegistry };
  /** The messaging apps (P5-10): the stores' own WhatsApp numbers through Meta. */
  readonly messagingApps: { readonly whatsapp: WhatsappSetup };
  /** Sends emails the API triggers (team invitations). */
  readonly mailer: Mailer;
  /** Public origin of the admin, for links in emails. */
  readonly appUrl: string;
  /** Object storage and image links for product media (P2-03, P2-04). */
  readonly media: { readonly storage: MediaStorage; readonly urls: MediaUrlBuilder };
  /** The product search engine (P5-11, ADR-0034); without it the database searches. */
  readonly productSearch?: ProductSearch;
  /**
   * Subscriptions' gateway and where their notices go (P5-12, ADR-0035); without it, cards
   * cannot be saved or charged from the admin.
   */
  readonly billing?: { readonly gateway: BillingGateway; readonly notify: BillingNotifier };
  /** Starts and cancels background workflows (Temporal, P2-09). */
  readonly jobs: JobStarter;
  /** Checks business owners' identity (P5-03): the provider, or its local simulator. */
  readonly identity: IdentityVerifier;
  /** Where the request came from (the audit log keeps it masked). */
  readonly origin: { readonly ip: string | null };
  /** Counts one request against a named limit for this client. */
  readonly consumeRateLimit: (
    name: string,
    rule: { readonly window: number; readonly max: number },
  ) => Promise<GraphqlRateLimitDecision>;
}

/** Store and account checks already answered in this request, for the refusal message. */
const answeredChecks = new WeakMap<GraphqlContext, Map<string, boolean>>();

/**
 * Runs a store or account permission check and remembers whether the target was visible,
 * so a refusal can say "not found" (not theirs) or "forbidden" (theirs, not allowed).
 *
 * @param context - The request context.
 * @param kind - Store or account.
 * @param scope - Target, area and required access.
 * @returns True when allowed.
 */
async function checkScopedAccess(
  context: GraphqlContext,
  kind: 'store' | 'account',
  scope: ScopedAccess,
): Promise<boolean> {
  if (!context.access) return false;
  const found = await context.access[kind](scope.id);
  let visible = answeredChecks.get(context);
  if (!visible) {
    visible = new Map();
    answeredChecks.set(context, visible);
  }
  visible.set(`${kind}:${scope.id}`, found !== null);
  return found !== null && hasAreaAccess(found.permissions, scope.area, scope.access);
}

/** A failed store or account check, as the scope plugin reports it. */
interface ScopeFailure {
  readonly scope?: unknown;
  readonly parameter?: { readonly id?: unknown };
}

/**
 * Finds the failed store or account check in the scope plugin's report, which may nest
 * failures (all-of and any-of groups).
 *
 * @param failure - The plugin's failure report.
 * @returns The first failed `storeAccess` or `accountAccess` check, if any.
 */
function findScopeFailure(failure: unknown): ScopeFailure | null {
  const record = (failure ?? {}) as ScopeFailure & { failures?: unknown[] };
  if (record.scope === 'storeAccess' || record.scope === 'accountAccess') return record;
  for (const nested of record.failures ?? []) {
    const found = findScopeFailure(nested);
    if (found) return found;
  }
  return null;
}

/**
 * The error for a refused field: not signed in, not found (the store or account is not
 * theirs, never revealing that it exists), or forbidden (theirs, without the permission).
 *
 * @param context - The request context.
 * @param failure - Which scope failed, as the scope plugin reports it.
 * @returns The error.
 */
function createRefusalError(context: GraphqlContext, failure: unknown): GraphQLError {
  if (!context.viewer) {
    return new GraphQLError('Sign in to continue.', {
      extensions: { code: UNAUTHENTICATED_ERROR_CODE },
    });
  }
  const { scope, parameter } = findScopeFailure(failure) ?? {};
  const kind = scope === 'storeAccess' ? 'store' : scope === 'accountAccess' ? 'account' : null;
  const visible =
    kind && typeof parameter?.id === 'string'
      ? answeredChecks.get(context)?.get(`${kind}:${parameter.id}`)
      : true;
  return visible === false
    ? new GraphQLError('Not found.', { extensions: { code: 'NOT_FOUND' } })
    : new GraphQLError('Not allowed.', { extensions: { code: 'FORBIDDEN' } });
}

/**
 * Turns a refused service request into a GraphQL error the admin can read (`code`, and
 * `field` for validation); anything else stays internal (masked by the API).
 *
 * @param error - What the service threw.
 * @returns Never; always throws.
 * @throws GraphQLError for a `ServiceError`, the original error otherwise.
 */
export function rethrowAsGraphqlError(error: unknown): never {
  if (error instanceof ServiceError) {
    throw new GraphQLError(error.message, {
      extensions: { code: error.code, ...(error.field ? { field: error.field } : {}) },
    });
  }
  throw error;
}

/** The context once the `signedIn` scope passed. */
export type SignedInGraphqlContext = GraphqlContext & { readonly viewer: SignedInUser };

/** The error for a field that needs a session (default deny, ADR-0013). */
export const UNAUTHENTICATED_ERROR_CODE = 'UNAUTHENTICATED';

/**
 * Narrows a context to a signed-in one inside a field guarded by `signedIn`.
 *
 * @param context - The request context.
 * @returns The same context, with a viewer.
 * @throws GraphQLError `UNAUTHENTICATED` when there is none (should not happen behind the scope).
 */
export function requireViewer(context: GraphqlContext): SignedInGraphqlContext {
  if (!context.viewer) {
    throw new GraphQLError('Sign in to continue.', {
      extensions: { code: UNAUTHENTICATED_ERROR_CODE },
    });
  }
  return context as SignedInGraphqlContext;
}

/**
 * Reads who made a request and from where, for the audit log (`runAudited`).
 *
 * @param context - A signed-in request's context.
 * @returns The person and their address.
 */
export function readAuditOrigin(context: SignedInGraphqlContext): {
  readonly userId: string;
  readonly name: string;
  readonly ip: string | null;
} {
  return { userId: context.viewer.userId, name: context.viewer.name, ip: context.origin.ip };
}

/** The one builder every module adds to; `createGraphqlSchema` turns it into a schema. */
export const builder = new SchemaBuilder<{
  Context: GraphqlContext;
  AuthScopes: {
    /** Open to anyone, stated on purpose (an invitation preview); rate-limit such fields. */
    public: boolean;
    signedIn: boolean;
    storeAccess: ScopedAccess;
    accountAccess: ScopedAccess;
  };
  DefaultFieldNullability: false;
  Scalars: {
    DateTime: { Input: Date; Output: Date };
    MinorAmount: { Input: number; Output: number };
    JSON: { Input: unknown; Output: unknown };
  };
}>({
  plugins: [ScopeAuthPlugin],
  defaultFieldNullability: false,
  scopeAuth: {
    authScopes: (context) => ({
      public: true,
      signedIn: context.viewer !== null,
      storeAccess: (scope) => checkScopedAccess(context, 'store', scope),
      accountAccess: (scope) => checkScopedAccess(context, 'account', scope),
    }),
    unauthorizedError: (_parent, context, _info, result) =>
      createRefusalError(context, result.failure),
  },
});

builder.scalarType('DateTime', {
  description: 'A moment in time, as an ISO 8601 string in UTC.',
  serialize: (value) => value.toISOString(),
  parseValue: (value) => {
    const date = new Date(String(value));
    if (Number.isNaN(date.getTime())) throw new GraphQLError('Invalid DateTime.');
    return date;
  },
});

builder.scalarType('MinorAmount', {
  description:
    'An amount in a currency’s minor unit (ADR-0016): a non-negative integer up to 10^12, beyond GraphQL’s 32-bit Int.',
  serialize: (value) => value,
  parseValue: (value) => {
    if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < 0 || value > 1e12) {
      throw new GraphQLError('Invalid MinorAmount.');
    }
    return value;
  },
});

builder.scalarType('JSON', {
  description:
    'A JSON value whose shape the field documents (theme settings); the service checks it with its own schema.',
  serialize: (value) => value,
  parseValue: (value) => value,
});

builder.queryType({});
builder.mutationType({});

/**
 * Removes GraphQL's `null`s from an input object (absent and null mean "not set" to the
 * services, whose validation fills defaults). Given some keys, only their nulls go: the other
 * fields keep `null`, which there means "clear it" (P4-03b's bank details).
 *
 * @param input - The input as GraphQL parsed it.
 * @param keys - The fields whose nulls go; every field when absent.
 * @returns The same fields without those `null` values.
 */
export function removeNullFields<T extends object, Key extends keyof T = keyof T>(
  input: T,
  keys?: readonly Key[],
): { [K in keyof T]: K extends Key ? Exclude<T[K], null> : T[K] } {
  return Object.fromEntries(
    Object.entries(input).filter(
      ([key, value]) => !(value === null && (!keys || keys.includes(key as Key))),
    ),
  ) as never;
}

/** One field of a signed upload form, as the admin posts it (P2-03, P2-10). */
export const UploadFieldType = builder
  .objectRef<{ readonly name: string; readonly value: string }>('UploadField')
  .implement({
    fields: (t) => ({ name: t.exposeString('name'), value: t.exposeString('value') }),
  });

/**
 * Lists a signed upload form's fields for GraphQL.
 *
 * @param form - The form.
 * @param form.fields - Its fields by name.
 * @returns The fields as name and value pairs (GraphQL type `UploadField`).
 */
export function listUploadFields(form: {
  readonly fields: Readonly<Record<string, string>>;
}): { name: string; value: string }[] {
  return Object.entries(form.fields).map(([name, value]) => ({ name, value }));
}

/** The areas a store's fields are guarded by. */
type StoreFieldArea = Extract<
  PermissionArea,
  'settings' | 'products' | 'onlineStore' | 'orders' | 'refunds' | 'customers' | 'payouts'
>;

/**
 * The scope a field needs in a store: an area at a level, for `authScopes`. The services
 * check again, so a field's scope is the first gate, not the only one.
 *
 * @param area - The permission area: `products` (the catalog, its stock and its jobs),
 *   `onlineStore` (themes, pages, menus, redirects and preferences, P3-10) or `settings` (the
 *   store's locations and domains), or `orders` (P4-06); or several, any of which is enough
 *   (billing's read: settings or payouts, P5-14).
 * @param access - View to read, edit to change.
 * @returns The scope builder for `authScopes`.
 */
export function requireStoreArea(
  area: StoreFieldArea | readonly StoreFieldArea[],
  access: 'view' | 'edit',
): (
  root: unknown,
  args: { storeId: string | number },
) => {
  storeAccess: {
    id: string;
    area: StoreFieldArea | readonly StoreFieldArea[];
    access: 'view' | 'edit';
  };
} {
  return (_root, { storeId }) => ({
    storeAccess: { id: String(storeId), area, access },
  });
}
