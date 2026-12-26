// The platform admin's GraphQL schema (P5-04, ADR-0029): apart from the merchants' schema,
// every root field needs a passkey session, and the services then refuse who is not staff.
import { graphql, type GraphQLField, type GraphQLObjectType } from 'graphql';
import { describe, expect, it } from 'vitest';
import { createLocalFieldCipher } from '../src/field-cipher.ts';
import { createGraphqlSchema } from '../src/graphql/index.ts';
import { createPlatformGraphqlSchema } from '../src/modules/platform/index.ts';
import { createPerson } from './identity-harness.ts';
import { storage } from './media-harness.ts';
import { client } from './store-harness.ts';
import type { SignedInUser } from '../src/modules/identity/index.ts';

const schema = createPlatformGraphqlSchema();

/**
 * Runs a document against the platform schema as someone.
 *
 * @param source - The document.
 * @param viewer - Who is signed in with a passkey, or `null`.
 * @returns The result.
 */
async function runPlatformDocument(source: string, viewer: SignedInUser | null) {
  return graphql({
    schema,
    source,
    contextValue: {
      viewer,
      database: client,
      cipher: createLocalFieldCipher(Buffer.alloc(32, 9)),
      storage,
    },
  });
}

/**
 * Lists a root type's fields.
 *
 * @param type - The root type.
 * @returns Its fields.
 */
function listRootFields(
  type: GraphQLObjectType | null | undefined,
): GraphQLField<unknown, unknown>[] {
  return Object.values(type?.getFields() ?? {});
}

describe('the platform schema', () => {
  it('states the staff scope on every root field', () => {
    const fields = [
      ...listRootFields(schema.getQueryType()),
      ...listRootFields(schema.getMutationType()),
    ];
    expect(fields.length).toBeGreaterThan(5);
    for (const field of fields) {
      const options = field.extensions['pothosOptions'] as { authScopes?: unknown } | undefined;
      expect([field.name, options?.authScopes]).toEqual([field.name, { staff: true }]);
    }
  });

  it('shares no field with the merchants’ schema', () => {
    const merchants = createGraphqlSchema();
    const names = (fields: GraphQLField<unknown, unknown>[]) => fields.map((field) => field.name);
    const merchantFields = new Set([
      ...names(listRootFields(merchants.getQueryType())),
      ...names(listRootFields(merchants.getMutationType())),
    ]);
    const shared = [
      ...names(listRootFields(schema.getQueryType())),
      ...names(listRootFields(schema.getMutationType())),
    ].filter((name) => merchantFields.has(name));
    expect(shared).toEqual([]);
  });

  it('refuses without a passkey session, and a person who is not staff', async () => {
    const anonymous = await runPlatformDocument('{ platformViewer { id } }', null);
    expect(anonymous.errors?.[0]?.extensions['code']).toBe('UNAUTHENTICATED');
    const person = await createPerson();
    const stranger = await runPlatformDocument('{ platformViewer { id } }', person);
    expect(stranger.errors?.[0]?.extensions['code']).toBe('FORBIDDEN');
    const merchants = await runPlatformDocument(
      '{ platformMerchants(tab: all, page: 1) { total } }',
      person,
    );
    expect(merchants.errors?.[0]?.extensions['code']).toBe('FORBIDDEN');
  });
});
