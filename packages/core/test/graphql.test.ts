// The admin GraphQL schema against the real test database (docs/tasks/P1-04, ADR-0013).
import { DISABLED_WHATSAPP_SETUP } from '../src/modules/notifications/index.ts';
import { STOREFRONT_TEST_CONTEXT } from './store-harness.ts';
import { randomUUID } from 'node:crypto';
import {
  closeDatabaseClient,
  createDatabaseClient,
  readDatabaseConfig,
  runInTenantContext,
} from '@zkzok/db';
import {
  graphql,
  isObjectType,
  parse,
  specifiedRules,
  validate,
  type ExecutionResult,
} from 'graphql';
import { afterAll, describe, expect, it } from 'vitest';
import {
  createGraphqlSchema,
  createQueryLimitRules,
  type GraphqlContext,
  renderGraphqlSchema,
  writeGraphqlSchema,
} from '../src/graphql/index.ts';
import { accountMembers } from '../src/modules/accounts/index.ts';
import {
  assignStoreRole,
  createAccessEvaluator,
  listAccountRoles,
  PERMISSION_AREAS,
} from '../src/modules/permissions/index.ts';
import { fakeJobs } from './jobs-harness.ts';
import { imgproxy, storage } from './media-harness.ts';

const config = readDatabaseConfig({
  DATABASE_URL: process.env['TEST_DATABASE_URL'],
  DATABASE_OWNER_URL: process.env['TEST_DATABASE_OWNER_URL'],
});
const database = createDatabaseClient(config.DATABASE_URL, { applicationName: 'graphql-test' });
const schema = createGraphqlSchema();

afterAll(async () => {
  await closeDatabaseClient(database);
});

// A request context: signed in as `userId` unless null; rate limits allow unless told not to.
function createContext(userId: string | null, allowed = true): GraphqlContext {
  return {
    viewer: userId
      ? { userId, name: 'Rania Odeh', email: `${userId}@graphql.test`, locale: 'ar' }
      : null,
    access: userId ? createAccessEvaluator(database, userId) : null,
    database,
    ...STOREFRONT_TEST_CONTEXT,
    mailer: { sendMail: () => Promise.resolve(), close: () => undefined },
    appUrl: 'http://localhost:4320',
    media: { storage, urls: imgproxy },
    jobs: fakeJobs,
    paymentApps: { apps: () => null, webhookBaseUrl: 'https://api.zkzok.test' },
    shippingApps: { carriers: () => null },
    messagingApps: { whatsapp: DISABLED_WHATSAPP_SETUP },
    origin: { ip: '203.0.113.9' },
    consumeRateLimit: () => Promise.resolve({ allowed }),
  };
}

// Runs an operation and returns its result.
function run(
  source: string,
  context: GraphqlContext,
  variableValues: Record<string, unknown> = {},
): Promise<ExecutionResult> {
  return graphql({ schema, source, contextValue: context, variableValues });
}

// The `code` extension of the first error.
const readErrorCode = (result: ExecutionResult): unknown => result.errors?.[0]?.extensions['code'];

const STORE_FIELDS = 'id name subdomain address setupStep plan trialEndsAt';

const CREATE_STORE = `mutation ($input: StoreDetailsInput!) { createStore(input: $input) { ${STORE_FIELDS} } }`;

// Screen 03 input with a fresh address.
const detailsInput = () => ({
  name: 'Urban Threads',
  subdomain: `gql-${randomUUID().slice(0, 8)}`,
  industry: 'fashion',
  country: 'JO',
  sellingStage: 'starting',
});

describe('default deny', () => {
  it('requires a scope on every query and mutation field', () => {
    for (const type of [schema.getQueryType(), schema.getMutationType()]) {
      if (!type || !isObjectType(type)) throw new Error('missing root type');
      for (const field of Object.values(type.getFields())) {
        const options = field.extensions['pothosOptions'] as { authScopes?: unknown } | undefined;
        expect({ field: field.name, scoped: options?.authScopes !== undefined }).toEqual({
          field: field.name,
          scoped: true,
        });
      }
    }
  });

  it('opens only the invitation preview to anyone, on purpose', () => {
    const open: string[] = [];
    for (const type of [schema.getQueryType(), schema.getMutationType()]) {
      if (!type || !isObjectType(type)) throw new Error('missing root type');
      for (const field of Object.values(type.getFields())) {
        const options = field.extensions['pothosOptions'] as { authScopes?: unknown } | undefined;
        const scopes = options?.authScopes as { public?: boolean } | undefined;
        if (typeof scopes === 'object' && scopes.public) open.push(field.name);
      }
    }
    expect(open).toEqual(['invitation']);
  });

  it('refuses a request without a session', async () => {
    for (const source of ['{ viewer { id } }', '{ myStores { id } }']) {
      const result = await run(source, createContext(null));
      expect(readErrorCode(result)).toBe('UNAUTHENTICATED');
    }
    const mutation = await run(CREATE_STORE, createContext(null), { input: detailsInput() });
    expect(readErrorCode(mutation)).toBe('UNAUTHENTICATED');
  });
});

describe('the setup wizard over GraphQL', () => {
  it('creates a store, saves the markets and the plan, and lists it', async () => {
    const context = createContext(randomUUID());
    const input = detailsInput();
    const created = await run(CREATE_STORE, context, { input });
    expect(created.errors).toBeUndefined();
    const store = (created.data as { createStore: { id: string; address: string } }).createStore;
    expect(store.address).toBe(`${input.subdomain}.zkzok.com`);

    const markets = await run(
      `mutation ($id: ID!, $input: StoreMarketsInput!) { updateStoreMarkets(storeId: $id, input: $input) { setupStep languages defaultCurrency } }`,
      context,
      {
        id: store.id,
        input: {
          languages: ['ar', 'en'],
          defaultLanguage: 'ar',
          currencies: ['JOD', 'USD'],
          defaultCurrency: 'JOD',
          primaryMarket: 'JO',
          otherMarkets: ['SA'],
        },
      },
    );
    expect(markets.data).toEqual({
      updateStoreMarkets: { setupStep: 'plan', languages: ['ar', 'en'], defaultCurrency: 'JOD' },
    });

    const plan = await run(
      `mutation ($id: ID!) { chooseStorePlan(storeId: $id, input: { plan: pro, billingInterval: monthly }) { setupStep plan trialEndsAt } }`,
      context,
      { id: store.id },
    );
    const chosen = (plan.data as { chooseStorePlan: { setupStep: string; trialEndsAt: string } })
      .chooseStorePlan;
    expect(chosen.setupStep).toBe('done');
    expect(Date.parse(chosen.trialEndsAt) - Date.now()).toBeGreaterThan(13 * 24 * 3600 * 1000);

    const listed = await run('{ myStores { id setupStep } viewer { email } }', context);
    expect(listed.data).toMatchObject({ myStores: [{ id: store.id, setupStep: 'done' }] });
  });

  it("answers null for another person's store and refuses to change it", async () => {
    const created = await run(CREATE_STORE, createContext(randomUUID()), { input: detailsInput() });
    const id = (created.data as { createStore: { id: string } }).createStore.id;
    const stranger = createContext(randomUUID());
    expect(
      (await run('query ($id: ID!) { store(id: $id) { id } }', stranger, { id })).data,
    ).toEqual({
      store: null,
    });
    const refused = await run(
      `mutation ($id: ID!) { chooseStorePlan(storeId: $id, input: { plan: pro, billingInterval: monthly }) { id } }`,
      stranger,
      { id },
    );
    expect(readErrorCode(refused)).toBe('NOT_FOUND');
  });

  it('reports a taken address and an invalid field with their codes', async () => {
    const input = detailsInput();
    await run(CREATE_STORE, createContext(randomUUID()), { input });
    const taken = await run(CREATE_STORE, createContext(randomUUID()), { input });
    expect(taken.errors?.[0]?.extensions).toMatchObject({
      code: 'SUBDOMAIN_TAKEN',
      field: 'subdomain',
    });
    const empty = await run(CREATE_STORE, createContext(randomUUID()), {
      input: { ...detailsInput(), name: '   ' },
    });
    expect(empty.errors?.[0]?.extensions).toMatchObject({ code: 'VALIDATION', field: 'name' });
  });

  it('checks addresses, within a rate limit', async () => {
    const free = await run(
      '{ subdomainAvailability(subdomain: "Fresh-Name-123") { subdomain available problem } }',
      createContext(randomUUID()),
    );
    expect(free.data).toEqual({
      subdomainAvailability: { subdomain: 'fresh-name-123', available: true, problem: null },
    });
    const reserved = await run(
      '{ subdomainAvailability(subdomain: "admin") { problem } }',
      createContext(randomUUID()),
    );
    expect(reserved.data).toEqual({ subdomainAvailability: { problem: 'reserved' } });
    const limited = await run(
      '{ subdomainAvailability(subdomain: "x") { available } }',
      createContext(randomUUID(), false),
    );
    expect(readErrorCode(limited)).toBe('RATE_LIMITED');
  });
});

describe('query limits', () => {
  // Validation errors of a query under the API's rules.
  const validateWithLimits = (source: string) =>
    validate(schema, parse(source), [...specifiedRules, ...createQueryLimitRules()]).map(
      (error) => error.extensions['code'],
    );

  it('accepts what the admin sends', () => {
    expect(
      validateWithLimits(
        `{ viewer { id } myStores { ${STORE_FIELDS} } setupOptions { plans { id } } }`,
      ),
    ).toEqual([]);
  });

  it('refuses too many aliases, also through fragments', () => {
    const aliases = Array.from(
      { length: 16 },
      (_, index) => `a${String(index)}: viewer { id }`,
    ).join(' ');
    expect(validateWithLimits(`{ ${aliases} }`)).toContain('QUERY_TOO_COMPLEX');
    const fragment = `fragment F on Query { ${Array.from({ length: 8 }, (_, index) => `f${String(index)}: viewer { id }`).join(' ')} }`;
    expect(validateWithLimits(`{ ...F x: viewer { id } ...F } ${fragment}`)).toContain(
      'QUERY_TOO_COMPLEX',
    );
  });

  it('refuses a query selecting too many fields', () => {
    const fragment = `fragment S on Store { ${STORE_FIELDS} createdAt country industry }`;
    const many = Array.from({ length: 120 }, () => 'myStores { ...S }').join(' ');
    expect(validateWithLimits(`{ ${many} } ${fragment}`)).toContain('QUERY_TOO_COMPLEX');
  });
});

describe('permissions over GraphQL (P1-05)', () => {
  // An owner's store, and a member of the same account without any role yet.
  async function createStoreWithMember(): Promise<{
    owner: string;
    member: string;
    storeId: string;
    accountId: string;
  }> {
    const owner = randomUUID();
    const created = await run(
      `mutation ($input: StoreDetailsInput!) { createStore(input: $input) { id } }`,
      createContext(owner),
      {
        input: detailsInput(),
      },
    );
    const storeId = (created.data as { createStore: { id: string } }).createStore.id;
    const accounts = await run('{ myAccounts { id } }', createContext(owner));
    const accountId = (accounts.data as { myAccounts: { id: string }[] }).myAccounts[0]?.id ?? '';
    const member = randomUUID();
    await runInTenantContext(database, { accountId }, (tx) =>
      tx.insert(accountMembers).values({ accountId, userId: member, role: 'member' }),
    );
    return { owner, member, storeId, accountId };
  }

  const PLAN = `mutation ($id: ID!) { chooseStorePlan(storeId: $id, input: { plan: pro, billingInterval: monthly }) { id } }`;

  it('hides a store from a member without a role there, as not found', async () => {
    const { member, storeId } = await createStoreWithMember();
    const read = await run(
      'query ($id: ID!) { store(id: $id) { id } myStores { id } }',
      createContext(member),
      { id: storeId },
    );
    expect(read.data).toEqual({ store: null, myStores: [] });
    expect(readErrorCode(await run(PLAN, createContext(member), { id: storeId }))).toBe(
      'NOT_FOUND',
    );
  });

  it('forbids a change the member’s role does not allow, and allows it after the role changes', async () => {
    const { owner, member, storeId, accountId } = await createStoreWithMember();
    const { roles } = await listAccountRoles(database, owner, accountId);
    const accountant = roles.find((role) => role.template === 'accountant');
    const admin = roles.find((role) => role.template === 'admin');
    await assignStoreRole(database, owner, {
      storeId,
      memberUserId: member,
      roleId: accountant?.id ?? '',
    });
    const seen = await run('query ($id: ID!) { store(id: $id) { id } }', createContext(member), {
      id: storeId,
    });
    expect(seen.data).toEqual({ store: { id: storeId } });
    expect(readErrorCode(await run(PLAN, createContext(member), { id: storeId }))).toBe(
      'FORBIDDEN',
    );

    await assignStoreRole(database, owner, {
      storeId,
      memberUserId: member,
      roleId: admin?.id ?? '',
    });
    const markets = await run(
      `mutation ($id: ID!) { updateStoreMarkets(storeId: $id, input: { languages: [en], defaultLanguage: en, currencies: [USD], defaultCurrency: USD, primaryMarket: US, otherMarkets: [] }) { setupStep } }`,
      createContext(member),
      { id: storeId },
    );
    expect(markets.errors).toBeUndefined();
  });

  it('serves roles to who may see them, and creates a role', async () => {
    const { owner, member, accountId } = await createStoreWithMember();
    const listed = await run(
      'query ($id: ID!) { accountRoles(accountId: $id) { ownerCount roles { name template memberCount permissions { area level export } } } }',
      createContext(owner),
      { id: accountId },
    );
    const overview = (
      listed.data as {
        accountRoles: {
          ownerCount: number;
          roles: { template: string | null; permissions: unknown[] }[];
        };
      }
    ).accountRoles;
    expect(overview.ownerCount).toBe(1);
    expect(overview.roles.map((role) => role.template)).toEqual([
      'admin',
      'manager',
      'accountant',
      'support',
      'fulfillment',
    ]);
    // One row per area (eleven since the online store's, P3-10).
    expect(overview.roles[0]?.permissions).toHaveLength(PERMISSION_AREAS.length);

    expect(
      readErrorCode(
        await run(
          'query ($id: ID!) { accountRoles(accountId: $id) { ownerCount } }',
          createContext(member),
          { id: accountId },
        ),
      ),
    ).toBe('FORBIDDEN');
    expect(
      readErrorCode(
        await run(
          'query ($id: ID!) { accountRoles(accountId: $id) { ownerCount } }',
          createContext(randomUUID()),
          { id: accountId },
        ),
      ),
    ).toBe('NOT_FOUND');

    const created = await run(
      `mutation ($id: ID!) { createRole(accountId: $id, input: { name: "Marketing", permissions: [{ area: marketing, level: edit, export: true }], limits: { hideCustomerContact: true } }) { name template permissions { area level } limits { hideCustomerContact refundApprovalThresholdUsd } } }`,
      createContext(owner),
      { id: accountId },
    );
    const role = (
      created.data as {
        createRole: {
          name: string;
          template: null;
          permissions: { area: string; level: string }[];
          limits: unknown;
        };
      }
    ).createRole;
    expect(role.template).toBeNull();
    expect(role.permissions.find((row) => row.area === 'marketing')?.level).toBe('edit');
    expect(role.limits).toEqual({ hideCustomerContact: true, refundApprovalThresholdUsd: null });
  });
});

describe('the team over GraphQL (P1-06)', () => {
  it('answers an unusable invitation link the same way, signed in or not, within a rate limit', async () => {
    const query = 'query ($token: String!) { invitation(token: $token) { email } }';
    for (const context of [createContext(null), createContext(randomUUID())]) {
      expect(readErrorCode(await run(query, context, { token: 'nope' }))).toBe(
        'INVITATION_INVALID',
      );
    }
    expect(readErrorCode(await run(query, createContext(null, false), { token: 'nope' }))).toBe(
      'RATE_LIMITED',
    );
  });

  it('serves the team to who may see it, and hides it from others', async () => {
    const owner = randomUUID();
    await run(
      `mutation ($input: StoreDetailsInput!) { createStore(input: $input) { id } }`,
      createContext(owner),
      { input: detailsInput() },
    );
    const accounts = await run('{ myAccounts { id } }', createContext(owner));
    const accountId = (accounts.data as { myAccounts: { id: string }[] }).myAccounts[0]?.id ?? '';
    const query =
      'query ($id: ID!) { teamMembers(accountId: $id) { userId isOwner } teamInvitations(accountId: $id) { id } }';
    expect(readErrorCode(await run(query, createContext(randomUUID()), { id: accountId }))).toBe(
      'NOT_FOUND',
    );
    const member = randomUUID();
    await runInTenantContext(database, { accountId }, (tx) =>
      tx.insert(accountMembers).values({ accountId, userId: member, role: 'member' }),
    );
    expect(readErrorCode(await run(query, createContext(member), { id: accountId }))).toBe(
      'FORBIDDEN',
    );
    const own = await run(query, createContext(owner), { id: accountId });
    // The owner here has no identity row (stand-in session), so the list is empty.
    expect(own.errors).toBeUndefined();
    expect(own.data).toEqual({ teamMembers: [], teamInvitations: [] });
  });
});

describe('the activity log over GraphQL (P1-07)', () => {
  const LOG = `query ($id: ID!, $filter: ActivityFilterInput) {
    activityLog(accountId: $id, first: 10, filter: $filter) {
      nextCursor
      events { action category actorName source ipMasked storeIds details }
    }
  }`;

  it('records what the owner did with a masked address, and serves it to who may see it', async () => {
    const owner = randomUUID();
    const created = await run(
      `mutation ($input: StoreDetailsInput!) { createStore(input: $input) { id } }`,
      createContext(owner),
      { input: detailsInput() },
    );
    const storeId = (created.data as { createStore: { id: string } }).createStore.id;
    const accounts = await run('{ myAccounts { id } }', createContext(owner));
    const accountId = (accounts.data as { myAccounts: { id: string }[] }).myAccounts[0]?.id ?? '';
    await run(
      `mutation ($id: ID!, $input: RoleInput!) { createRole(accountId: $id, input: $input) { id } }`,
      createContext(owner),
      {
        id: accountId,
        input: {
          name: 'Audit role',
          permissions: [{ area: 'orders', level: 'view', export: false }],
          limits: { hideCustomerContact: false, refundApprovalThresholdUsd: null },
        },
      },
    );

    const log = await run(LOG, createContext(owner), { id: accountId });
    expect(log.errors).toBeUndefined();
    const events = (log.data as { activityLog: { events: { action: string; details: string }[] } })
      .activityLog.events;
    expect(events.map((event) => event.action)).toEqual(['role.created', 'store.created']);
    expect(events[1]).toMatchObject({
      category: 'store',
      actorName: 'Rania Odeh',
      source: 'web',
      ipMasked: '203.0.x.x',
      storeIds: [storeId],
    });
    expect(JSON.parse(events[0]?.details ?? '{}')).toEqual({
      roleName: 'Audit role',
      roleTemplate: null,
    });
    const stores = await run(LOG, createContext(owner), {
      id: accountId,
      filter: { category: 'store', periodDays: 7 },
    });
    expect((stores.data as { activityLog: { events: unknown[] } }).activityLog.events).toHaveLength(
      1,
    );
    expect(
      readErrorCode(
        await run(LOG, createContext(owner), { id: accountId, filter: { periodDays: 5 } }),
      ),
    ).toBe('VALIDATION');

    const member = randomUUID();
    await runInTenantContext(database, { accountId }, (tx) =>
      tx.insert(accountMembers).values({ accountId, userId: member, role: 'member' }),
    );
    expect(readErrorCode(await run(LOG, createContext(member), { id: accountId }))).toBe(
      'FORBIDDEN',
    );
    expect(readErrorCode(await run(LOG, createContext(randomUUID()), { id: accountId }))).toBe(
      'NOT_FOUND',
    );
  });
});

describe('the account hub over GraphQL (P1-08)', () => {
  it('archives and restores a store for its owner, records it, and refuses a member', async () => {
    const owner = randomUUID();
    const created = await run(
      `mutation ($input: StoreDetailsInput!) { createStore(input: $input) { id accountId status archivedAt } }`,
      createContext(owner),
      { input: detailsInput() },
    );
    const store = (
      created.data as { createStore: { id: string; accountId: string; status: string } }
    ).createStore;
    expect(store.status).toBe('setup');
    const member = randomUUID();
    await runInTenantContext(database, { accountId: store.accountId }, (tx) =>
      tx
        .insert(accountMembers)
        .values({ accountId: store.accountId, userId: member, role: 'member' }),
    );
    const ARCHIVE = 'mutation ($id: ID!) { archiveStore(storeId: $id) { status archivedAt } }';
    expect(readErrorCode(await run(ARCHIVE, createContext(member), { id: store.id }))).toBe(
      'FORBIDDEN',
    );
    const archived = await run(ARCHIVE, createContext(owner), { id: store.id });
    expect((archived.data as { archiveStore: { status: string } }).archiveStore.status).toBe(
      'archived',
    );
    const restored = await run(
      'mutation ($id: ID!) { restoreStore(storeId: $id) { status } }',
      createContext(owner),
      { id: store.id },
    );
    expect((restored.data as { restoreStore: { status: string } }).restoreStore.status).toBe(
      'setup',
    );
    const log = await run(
      'query ($id: ID!) { activityLog(accountId: $id, first: 5) { events { action } } }',
      createContext(owner),
      { id: store.accountId },
    );
    expect(
      (log.data as { activityLog: { events: { action: string }[] } }).activityLog.events.map(
        (event) => event.action,
      ),
    ).toEqual(['store.restored', 'store.archived', 'store.created']);
  });
});

describe('the schema file for the admin (ADR-0015)', () => {
  it('writes the SDL, then finds it current, and stale after a change', async () => {
    const { mkdtemp, writeFile } = await import('node:fs/promises');
    const { join } = await import('node:path');
    const { tmpdir } = await import('node:os');
    const file = join(await mkdtemp(join(tmpdir(), 'zkzok-schema-')), 'schema.graphql');
    expect(await writeGraphqlSchema(file, true)).toBe(false);
    expect(await writeGraphqlSchema(file, false)).toBe(true);
    expect(await writeGraphqlSchema(file, true)).toBe(true);
    expect(renderGraphqlSchema()).toContain('type Query');
    await writeFile(file, 'type Query { stale: Boolean }');
    expect(await writeGraphqlSchema(file, true)).toBe(false);
  });
});
