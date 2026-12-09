/**
 * The Pothos schema builder for the admin GraphQL API (ADR-0013): request context, the
 * `signedIn` scope, and the shared scalars. Modules add their types to this builder.
 * @module graphql
 */
import SchemaBuilder from '@pothos/core';
import ScopeAuthPlugin from '@pothos/plugin-scope-auth';
import type { DatabaseClient } from '@zkzok/db';
import { GraphQLError } from 'graphql';
import type { SignedInUser } from '../modules/identity/index.ts';

/** A rate-limit decision (the API counts in Valkey). */
export interface GraphqlRateLimitDecision {
  readonly allowed: boolean;
}

/** What every resolver can reach for one request. */
export interface GraphqlContext {
  /** Who is signed in, or `null`. */
  readonly viewer: SignedInUser | null;
  /** Database client (app role); services open tenant contexts themselves. */
  readonly database: DatabaseClient;
  /** Root domain of store addresses, e.g. `zkzok.com` (`<subdomain>.zkzok.com`). */
  readonly storefrontDomain: string;
  /** Counts one request against a named limit for this client. */
  readonly consumeRateLimit: (
    name: string,
    rule: { readonly window: number; readonly max: number },
  ) => Promise<GraphqlRateLimitDecision>;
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

/** The one builder every module adds to; `createGraphqlSchema` turns it into a schema. */
export const builder = new SchemaBuilder<{
  Context: GraphqlContext;
  AuthScopes: { signedIn: boolean };
  DefaultFieldNullability: false;
  Scalars: { DateTime: { Input: Date; Output: Date } };
}>({
  plugins: [ScopeAuthPlugin],
  defaultFieldNullability: false,
  scopeAuth: {
    authScopes: (context) => ({ signedIn: context.viewer !== null }),
    unauthorizedError: () =>
      new GraphQLError('Sign in to continue.', {
        extensions: { code: UNAUTHENTICATED_ERROR_CODE },
      }),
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

builder.queryType({});
builder.mutationType({});
