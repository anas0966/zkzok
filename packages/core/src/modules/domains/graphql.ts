/**
 * Stores' own domains in the admin GraphQL API (P3-08a, ADR-0026; screen 46 in P3-08b): the
 * store's addresses, adding a domain, checking it now (rate limited), making it primary, and
 * removing it. The `settings` area: view to read, edit to change. Adding, removing and the
 * primary address are recorded in the activity log (P3-08b).
 * @module domains
 */
import { GraphQLError } from 'graphql';
import {
  builder,
  requireStoreArea,
  requireViewer,
  rethrowAsGraphqlError,
  type GraphqlContext,
} from '../../graphql/builder.ts';
import { runStoreAudited } from '../stores/index.ts';
import { SENDER_DOMAIN_STATUSES, SSL_STATUSES, DOMAIN_STATUSES } from './schema.ts';
import type { CheckedSenderRecord, StoreSenderDomain } from './sender-domains.ts';
import {
  addStoreDomain,
  listStoreDomains,
  removeStoreDomain,
  setPrimaryStoreDomain,
  verifyStoreDomain,
  verifyStoreSenderDomain,
  type CheckedDomainRecord,
  type DomainsDependencies,
  type StoreDomain,
  type StoreDomainList,
} from './service.ts';

/** "Verify now": 20 checks a minute per person, as each one asks DNS. */
const VERIFY_LIMIT = { window: 60, max: 20 };

/**
 * The domains service's dependencies for a request.
 *
 * @param context - The request context.
 * @returns The database and the domains' services.
 */
function readDomainsDependencies(context: GraphqlContext): DomainsDependencies {
  return { database: context.database, ...context.domains };
}

const DomainStatusType = builder.enumType('DomainStatus', {
  description: 'Connecting (records or certificate pending), or serving the store.',
  values: DOMAIN_STATUSES,
});

const SslStatusType = builder.enumType('SslStatus', {
  description: 'The certificate: not requested yet, being issued, issued, or refused.',
  values: SSL_STATUSES,
});

const DomainRecordType = builder.objectRef<CheckedDomainRecord>('DomainRecord').implement({
  description: 'A DNS record that connects a domain, and whether the last check found it.',
  fields: (t) => ({
    purpose: t.string({
      description: '`ownership` (the TXT proof) or `routing`.',
      resolve: (record) => record.purpose,
    }),
    type: t.string({ description: '`TXT`, `A` or `CNAME`.', resolve: (record) => record.type }),
    name: t.exposeString('name', { description: 'The full name.' }),
    label: t.exposeString('label', {
      description: 'The name as DNS panels ask for it (`@`, `www`).',
    }),
    value: t.exposeString('value'),
    state: t.string({
      description: '`found`, `missing`, or `unchecked` before the first check.',
      resolve: (record) => record.state,
    }),
  }),
});

const StoreDomainType = builder.objectRef<StoreDomain>('StoreDomain').implement({
  description: 'A store’s own domain (screen 46).',
  fields: (t) => ({
    id: t.exposeID('id'),
    hostname: t.exposeString('hostname'),
    status: t.field({ type: DomainStatusType, resolve: (domain) => domain.status }),
    primary: t.exposeBoolean('primary'),
    sslStatus: t.field({ type: SslStatusType, resolve: (domain) => domain.sslStatus }),
    records: t.field({ type: [DomainRecordType], resolve: (domain) => [...domain.records] }),
    checkedAt: t.field({
      type: 'DateTime',
      nullable: true,
      resolve: (domain) => domain.checkedAt,
    }),
    createdAt: t.field({ type: 'DateTime', resolve: (domain) => domain.createdAt }),
  }),
});

const SenderDomainStatusType = builder.enumType('SenderDomainStatus', {
  description: 'Records or provider pending, or ready to send the store’s email from.',
  values: SENDER_DOMAIN_STATUSES,
});

const SenderRecordType = builder.objectRef<CheckedSenderRecord>('SenderRecord').implement({
  description: 'A DNS record that lets the store’s domain send email (screen 46).',
  fields: (t) => ({
    purpose: t.string({
      description: '`spf`, `dkim` or `dmarc`.',
      resolve: (record) => record.purpose,
    }),
    type: t.string({ description: '`TXT` or `CNAME`.', resolve: (record) => record.type }),
    name: t.exposeString('name', { description: 'The full name.' }),
    label: t.exposeString('label', {
      description: 'The name as DNS panels ask for it (`@`, `_dmarc`).',
    }),
    value: t.exposeString('value'),
    state: t.string({
      description: '`found`, `missing`, or `unchecked` before the first check.',
      resolve: (record) => record.state,
    }),
  }),
});

const SenderDomainType = builder.objectRef<StoreSenderDomain>('SenderDomain').implement({
  description: 'Sender email authentication for the primary custom domain (screen 46).',
  fields: (t) => ({
    domain: t.exposeString('domain'),
    address: t.exposeString('address', {
      description: 'The address order emails come from once verified.',
    }),
    status: t.field({ type: SenderDomainStatusType, resolve: (sender) => sender.status }),
    records: t.field({ type: [SenderRecordType], resolve: (sender) => [...sender.records] }),
    checkedAt: t.field({
      type: 'DateTime',
      nullable: true,
      resolve: (sender) => sender.checkedAt,
    }),
  }),
});

const StoreDomainListType = builder.objectRef<StoreDomainList>('StoreDomainList').implement({
  description: 'A store’s addresses: its free one, the primary one, and its own domains.',
  fields: (t) => ({
    freeHost: t.exposeString('freeHost'),
    primaryHost: t.exposeString('primaryHost'),
    domains: t.field({ type: [StoreDomainType], resolve: (list) => [...list.domains] }),
    sender: t.field({
      type: SenderDomainType,
      nullable: true,
      description: 'Sender email authentication, while a custom domain is primary.',
      resolve: (list) => list.sender,
    }),
  }),
});

/**
 * Adds the domains queries and mutations to the schema.
 *
 * @returns Nothing.
 */
export function registerDomainGraphql(): void {
  const readScope = requireStoreArea('settings', 'view');
  const writeScope = requireStoreArea('settings', 'edit');
  builder.queryFields((t) => ({
    storeDomains: t.field({
      type: StoreDomainListType,
      description: 'The store’s addresses and own domains (screen 46).',
      authScopes: readScope,
      args: { storeId: t.arg.id({ required: true }) },
      resolve: (_root, { storeId }, context) => {
        const { viewer } = requireViewer(context);
        return listStoreDomains(readDomainsDependencies(context), viewer.userId, storeId).catch(
          rethrowAsGraphqlError,
        );
      },
    }),
  }));
  builder.mutationFields((t) => ({
    addStoreDomain: t.field({
      type: StoreDomainType,
      description:
        'Adds a domain and checks it at once; refused when another store has it (`DOMAIN_TAKEN`).',
      authScopes: writeScope,
      args: {
        storeId: t.arg.id({ required: true }),
        hostname: t.arg.string({ required: true }),
      },
      resolve: (_root, { storeId, hostname }, context) => {
        return runStoreAudited(
          context,
          storeId,
          (database, userId) =>
            addStoreDomain(
              { ...readDomainsDependencies(context), database },
              userId,
              storeId,
              hostname,
            ),
          (domain) => ({
            action: 'onlineStore.domainAdded',
            details: { hostname: domain.hostname },
          }),
        );
      },
    }),
    verifyStoreDomain: t.field({
      type: StoreDomainType,
      description: '"Verify now": checks the domain’s records and certificate.',
      authScopes: writeScope,
      args: { storeId: t.arg.id({ required: true }), id: t.arg.id({ required: true }) },
      resolve: async (_root, { storeId, id }, context) => {
        const { viewer, consumeRateLimit } = requireViewer(context);
        const decision = await consumeRateLimit('domain-verify', VERIFY_LIMIT);
        if (!decision.allowed) {
          throw new GraphQLError('Too many checks.', { extensions: { code: 'RATE_LIMITED' } });
        }
        return verifyStoreDomain(
          readDomainsDependencies(context),
          viewer.userId,
          storeId,
          id,
        ).catch(rethrowAsGraphqlError);
      },
    }),
    verifyStoreSenderDomain: t.field({
      type: SenderDomainType,
      description: '"Verify now" on the sender email card: checks SPF, DKIM and DMARC.',
      authScopes: writeScope,
      args: { storeId: t.arg.id({ required: true }) },
      resolve: async (_root, { storeId }, context) => {
        const { viewer, consumeRateLimit } = requireViewer(context);
        const decision = await consumeRateLimit('domain-verify', VERIFY_LIMIT);
        if (!decision.allowed) {
          throw new GraphQLError('Too many checks.', { extensions: { code: 'RATE_LIMITED' } });
        }
        return verifyStoreSenderDomain(
          readDomainsDependencies(context),
          viewer.userId,
          storeId,
        ).catch(rethrowAsGraphqlError);
      },
    }),
    setPrimaryStoreDomain: t.field({
      type: StoreDomainListType,
      description: 'Makes an active domain the primary address, or the free address (no id).',
      authScopes: writeScope,
      args: { storeId: t.arg.id({ required: true }), id: t.arg.id() },
      resolve: (_root, { storeId, id }, context) => {
        return runStoreAudited(
          context,
          storeId,
          (database, userId) =>
            setPrimaryStoreDomain(
              { ...readDomainsDependencies(context), database },
              userId,
              storeId,
              id ?? null,
            ),
          (list) => ({
            action: 'onlineStore.primaryDomainChanged',
            details: { hostname: list.primaryHost },
          }),
        );
      },
    }),
    removeStoreDomain: t.field({
      type: 'Boolean',
      description: 'Removes a domain from the store, the platform and the SSL provider.',
      authScopes: writeScope,
      args: { storeId: t.arg.id({ required: true }), id: t.arg.id({ required: true }) },
      resolve: async (_root, { storeId, id }, context) => {
        await runStoreAudited(
          context,
          storeId,
          (database, userId) =>
            removeStoreDomain(
              { ...readDomainsDependencies(context), database },
              userId,
              storeId,
              id,
            ),
          (hostname) => ({ action: 'onlineStore.domainRemoved', details: { hostname } }),
        );
        return true;
      },
    }),
  }));
}
