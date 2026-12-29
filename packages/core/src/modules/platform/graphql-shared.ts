/**
 * What the platform's GraphQL parts share (P5-04, ADR-0029): the request context, the
 * builder's types, and the call that runs a service for the signed-in staff member.
 * @module platform
 */
import type { DatabaseClient } from '@zkzok/db';
import { GraphQLError } from 'graphql';
import type { FieldCipher } from '../../field-cipher.ts';
import { UNAUTHENTICATED_ERROR_CODE, rethrowAsGraphqlError } from '../../graphql/builder.ts';
import type { SignedInUser } from '../identity/index.ts';
import type { MediaStorage } from '../media/index.ts';

/** What every platform resolver can reach for one request. */
export interface PlatformGraphqlContext {
  /** Who is signed in with a passkey, or `null` (any other session counts as none). */
  readonly viewer: SignedInUser | null;
  /** Database client (app role). */
  readonly database: DatabaseClient;
  /** Opens sealed fields; the review shows the IBAN masked only. */
  readonly cipher: FieldCipher;
  /** Where the verification documents are kept. */
  readonly storage: MediaStorage;
}

export type SignedInPlatformContext = PlatformGraphqlContext & { readonly viewer: SignedInUser };

/**
 * Narrows a context to a signed-in one behind the `staff` scope.
 *
 * @param context - The request context.
 * @returns The same context, with a viewer.
 * @throws GraphQLError `UNAUTHENTICATED`.
 */
export function requirePlatformViewer(context: PlatformGraphqlContext): SignedInPlatformContext {
  if (!context.viewer) {
    throw new GraphQLError('Sign in with a passkey to continue.', {
      extensions: { code: UNAUTHENTICATED_ERROR_CODE },
    });
  }
  return context as SignedInPlatformContext;
}

/**
 * Runs a service call for the signed-in staff member, its refusals as GraphQL errors.
 *
 * @param context - The request context.
 * @param call - The service call, given the viewer's id.
 * @returns What the call returns.
 * @throws GraphQLError for a refusal (`FORBIDDEN`, `NOT_FOUND`, `INVALID_STATE`…).
 */
export async function runPlatformCall<T>(
  context: PlatformGraphqlContext,
  call: (userId: string, context: SignedInPlatformContext) => Promise<T>,
): Promise<T> {
  const signedIn = requirePlatformViewer(context);
  try {
    return await call(signedIn.viewer.userId, signedIn);
  } catch (error) {
    return rethrowAsGraphqlError(error);
  }
}

/** The platform builder's types: the context, the `staff` scope, and dates. */
export interface PlatformSchemaTypes {
  Context: PlatformGraphqlContext;
  AuthScopes: { staff: boolean };
  DefaultFieldNullability: false;
  Scalars: { DateTime: { Input: Date; Output: Date } };
}

/** The platform's schema builder. */
export type PlatformBuilder = PothosSchemaTypes.SchemaBuilder<
  PothosSchemaTypes.ExtendDefaultTypes<PlatformSchemaTypes>
>;

/** The field builder of a platform object type whose rows are `Shape`. */
export type PlatformObjectFields<Shape> = PothosSchemaTypes.ObjectFieldBuilder<
  PothosSchemaTypes.ExtendDefaultTypes<PlatformSchemaTypes>,
  Shape
>;
