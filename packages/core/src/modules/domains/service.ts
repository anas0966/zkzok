/**
 * A store's own domains (P3-08a, ADR-0026, screen 46): adding one (kept to one store across
 * the platform), checking its records and certificate, making it the store's primary
 * address, and removing it; the worker's periodic check; and the hosts the storefront
 * serves for a store. Reading needs `settings: view`, changes `settings: edit`, and nothing is
 * changed in an archived store.
 * @module domains
 */
import { randomBytes } from 'node:crypto';
import {
  runInPublicStoreContext,
  runInTenantContext,
  type DatabaseClient,
  type TenantTransaction,
} from '@zkzok/db';
import { and, eq, sql } from 'drizzle-orm';
import { resolveStoreAreaScope, type RequiredAccess } from '../permissions/index.ts';
import { stores, writeStorePrimaryHost } from '../stores/index.ts';
import type { DomainServices, RecordState } from './checks.ts';
import {
  describeDomainRecords,
  DOMAIN_LIMITS,
  DomainError,
  normalizeDomainHost,
  type DomainRecord,
} from './rules.ts';
import {
  domainHostnames,
  storeDomains,
  storeSenderDomains,
  type DomainStatus,
  type SslStatus,
} from './schema.ts';
import { DEFAULT_SENDER_LOCAL_PART } from './sender-rules.ts';
import {
  checkPendingSenderDomains,
  readStoreSenderDomain,
  syncStoreSenderDomain,
  verifyStoreSenderDomainIn,
  type StoreSenderDomain,
} from './sender-domains.ts';

/** What the domains service needs: the database, and the configured services. */
export interface DomainsDependencies extends DomainServices {
  readonly database: DatabaseClient;
}

/** A record as screen 46 shows it: what to add, and whether the last check found it. */
export interface CheckedDomainRecord extends DomainRecord {
  readonly state: RecordState | 'unchecked';
}

/** A domain as screen 46 shows it. */
export interface StoreDomain {
  readonly id: string;
  readonly hostname: string;
  readonly status: DomainStatus;
  readonly primary: boolean;
  readonly sslStatus: SslStatus;
  readonly records: readonly CheckedDomainRecord[];
  readonly checkedAt: Date | null;
  readonly createdAt: Date;
}

/** A store's addresses: its free one, the primary one, and its own domains. */
export interface StoreDomainList {
  readonly freeHost: string;
  /** The free address unless an active own domain is primary. */
  readonly primaryHost: string;
  readonly domains: readonly StoreDomain[];
  /** Sender email authentication for the primary custom domain (P4-02c), or `null`. */
  readonly sender: StoreSenderDomain | null;
}

/** The hosts the storefront serves for a store, all leading to its primary one. */
export interface StoreHostList {
  readonly primaryHost: string;
  readonly defaultLocale: string;
  readonly hosts: readonly string[];
}

type DomainRow = typeof storeDomains.$inferSelect;

/**
 * Checks the person's access to the store's domains.
 *
 * @param client - The database client.
 * @param userId - The person.
 * @param storeId - The store.
 * @param required - View to read, edit to change.
 * @returns The store's context and the store.
 * @throws DomainError `NOT_FOUND`, `FORBIDDEN`, `ARCHIVED`.
 * @see resolveStoreAreaScope - the access check.
 */
async function requireDomainAccess(
  client: DatabaseClient,
  userId: string,
  storeId: string,
  required: RequiredAccess,
) {
  const scope = await resolveStoreAreaScope(client, userId, storeId, 'settings', required);
  if (typeof scope === 'string') throw new DomainError(scope);
  return scope;
}

/**
 * Describes a domain for screen 46, with each record's state from the last check.
 *
 * @param deps - The routing targets.
 * @param row - The domain.
 * @param primaryHost - The store's primary host.
 * @returns The domain.
 */
function describeStoreDomain(
  deps: Pick<DomainsDependencies, 'routing'>,
  row: DomainRow,
  primaryHost: string | null,
): StoreDomain {
  const readState = (record: DomainRecord): CheckedDomainRecord['state'] => {
    if (!row.checkedAt) return 'unchecked';
    const verified = record.purpose === 'ownership' ? row.ownershipVerified : row.routingVerified;
    return verified ? 'found' : 'missing';
  };
  return {
    id: row.id,
    hostname: row.hostname,
    status: row.status,
    primary: row.status === 'active' && row.hostname === primaryHost,
    sslStatus: row.sslStatus,
    records: describeDomainRecords(row.hostname, row.verificationToken, deps.routing).map(
      (record) => ({ ...record, state: readState(record) }),
    ),
    checkedAt: row.checkedAt,
    createdAt: row.createdAt,
  };
}

/**
 * Reads one of the store's domains.
 *
 * @param tx - The store's transaction.
 * @param domainId - The domain.
 * @returns The domain.
 * @throws DomainError `NOT_FOUND`.
 */
async function readDomainRow(tx: TenantTransaction, domainId: string): Promise<DomainRow> {
  const [row] = /^[0-9a-f-]{36}$/u.test(domainId)
    ? await tx.select().from(storeDomains).where(eq(storeDomains.id, domainId))
    : [];
  if (!row) throw new DomainError('NOT_FOUND');
  return row;
}

/**
 * Checks a domain once: its ownership record, then its routing records, then, once both are
 * there, its certificate (registering the domain at the SSL provider the first time). The
 * domain serves the store once all three are done.
 *
 * @param deps - DNS, the SSL provider and the routing targets.
 * @param tx - The store's transaction.
 * @param row - The domain.
 * @returns The domain as saved.
 * @see describeDomainRecords - the records.
 */
async function runDomainCheck(
  deps: Pick<DomainsDependencies, 'dns' | 'ssl' | 'routing'>,
  tx: TenantTransaction,
  row: DomainRow,
): Promise<DomainRow> {
  const records = describeDomainRecords(row.hostname, row.verificationToken, deps.routing);
  const states = await Promise.all(records.map((record) => deps.dns.checkRecord(record)));
  // Every record of the kind is there, and there is one at least (no A record configured
  // means an apex domain cannot be routed yet).
  const isFound = (purpose: DomainRecord['purpose']) =>
    records.some((record) => record.purpose === purpose) &&
    records.every((record, index) => record.purpose !== purpose || states[index] === 'found');
  const ownershipVerified = isFound('ownership');
  const routingVerified = ownershipVerified && isFound('routing');
  let { providerId, sslStatus } = row;
  if (routingVerified) {
    if (providerId) {
      sslStatus = await deps.ssl.readState(providerId);
    } else {
      const registered = await deps.ssl.register(row.hostname);
      providerId = registered.id;
      sslStatus = registered.state;
    }
  }
  const status: DomainStatus =
    row.status === 'active' || (routingVerified && sslStatus === 'active') ? 'active' : 'pending';
  const [saved] = await tx
    .update(storeDomains)
    .set({
      ownershipVerified,
      routingVerified,
      providerId,
      sslStatus,
      status,
      checkedAt: new Date(),
    })
    .where(eq(storeDomains.id, row.id))
    .returning();
  return saved ?? row;
}

/**
 * Lists the store's addresses: its free address, the primary one, and its own domains, oldest
 * first.
 *
 * @param deps - The database, the routing targets and the free address.
 * @param userId - Who asks (needs settings: view).
 * @param storeId - The store.
 * @returns The addresses.
 * @throws DomainError `NOT_FOUND`, `FORBIDDEN`.
 */
export async function listStoreDomains(
  deps: Pick<DomainsDependencies, 'database' | 'routing' | 'buildFreeHost' | 'senderDns'>,
  userId: string,
  storeId: string,
): Promise<StoreDomainList> {
  const scope = await requireDomainAccess(deps.database, userId, storeId, 'view');
  const { rows, sender } = await runInTenantContext(deps.database, scope.context, async (tx) => ({
    rows: await tx.select().from(storeDomains).orderBy(storeDomains.createdAt),
    sender: await readStoreSenderDomain(deps, tx, storeId),
  }));
  const freeHost = deps.buildFreeHost(scope.store.subdomain);
  const primaryHost = scope.store.primaryHost ?? freeHost;
  return {
    freeHost,
    primaryHost,
    domains: rows.map((row) => describeStoreDomain(deps, row, primaryHost)),
    sender,
  };
}

/**
 * Adds a domain to the store: normalized and checked, kept to this store across the
 * platform, with a new verification token; then checked at once (the merchant may have
 * added the records already).
 *
 * @param deps - The domains service's dependencies.
 * @param userId - Who adds it (needs settings: edit).
 * @param storeId - The store.
 * @param input - The domain as typed.
 * @returns The domain with its records.
 * @throws DomainError `NOT_FOUND`, `FORBIDDEN`, `ARCHIVED`, `VALIDATION` (`hostname.invalid`,
 *   `hostname.suffix`, `hostname.platform`), `DOMAIN_TAKEN`, `LIMIT_REACHED`.
 */
export async function addStoreDomain(
  deps: DomainsDependencies,
  userId: string,
  storeId: string,
  input: string,
): Promise<StoreDomain> {
  const scope = await requireDomainAccess(deps.database, userId, storeId, 'edit');
  const normalized = normalizeDomainHost(input, deps);
  if ('problem' in normalized) {
    throw new DomainError('VALIDATION', `hostname.${normalized.problem}`);
  }
  const { hostname } = normalized;
  // Another store's free address is the platform's, wherever the free addresses live.
  if (deps.buildFreeHost(hostname.split('.')[0] ?? '') === hostname) {
    throw new DomainError('VALIDATION', 'hostname.platform');
  }
  return runInTenantContext(deps.database, scope.context, async (tx) => {
    const [count] = await tx.select({ total: sql<number>`count(*)::int` }).from(storeDomains);
    if ((count?.total ?? 0) >= DOMAIN_LIMITS.perStore) throw new DomainError('LIMIT_REACHED');
    const claimed = await tx
      .insert(domainHostnames)
      .values({ hostname })
      .onConflictDoNothing()
      .returning();
    if (claimed.length === 0) throw new DomainError('DOMAIN_TAKEN');
    const [row] = await tx
      .insert(storeDomains)
      .values({
        storeId,
        hostname,
        verificationToken: randomBytes(16).toString('hex'),
        checkUntil: new Date(Date.now() + DOMAIN_LIMITS.checkDays * 86_400_000),
        createdBy: userId,
      })
      .returning();
    if (!row) throw new DomainError('NOT_FOUND');
    const checked = await runDomainCheck(deps, tx, row);
    return describeStoreDomain(deps, checked, scope.store.primaryHost);
  });
}

/**
 * Checks a domain now ("Verify now"), and keeps the worker checking it for 7 more days.
 *
 * @param deps - The domains service's dependencies.
 * @param userId - Who asks (needs settings: edit).
 * @param storeId - The store.
 * @param domainId - The domain.
 * @returns The domain after the check.
 * @throws DomainError `NOT_FOUND`, `FORBIDDEN`, `ARCHIVED`.
 */
export async function verifyStoreDomain(
  deps: DomainsDependencies,
  userId: string,
  storeId: string,
  domainId: string,
): Promise<StoreDomain> {
  const scope = await requireDomainAccess(deps.database, userId, storeId, 'edit');
  return runInTenantContext(deps.database, scope.context, async (tx) => {
    const row = await readDomainRow(tx, domainId);
    const checkUntil = new Date(Date.now() + DOMAIN_LIMITS.checkDays * 86_400_000);
    const checked = await runDomainCheck(deps, tx, { ...row, checkUntil });
    await tx.update(storeDomains).set({ checkUntil }).where(eq(storeDomains.id, row.id));
    return describeStoreDomain(deps, checked, scope.store.primaryHost);
  });
}

/**
 * Makes an active domain the store's primary address, or the free address again (null).
 * Every other host of the store then leads to it.
 *
 * @param deps - The database, the routing targets and the free address.
 * @param userId - Who changes it (needs settings: edit).
 * @param storeId - The store.
 * @param domainId - The domain, or null for the free address.
 * @returns The store's addresses after the change.
 * @throws DomainError `NOT_FOUND`, `FORBIDDEN`, `ARCHIVED`, `NOT_ACTIVE`.
 */
export async function setPrimaryStoreDomain(
  deps: Pick<
    DomainsDependencies,
    'database' | 'routing' | 'buildFreeHost' | 'dns' | 'email' | 'senderDns'
  >,
  userId: string,
  storeId: string,
  domainId: string | null,
): Promise<StoreDomainList> {
  const scope = await requireDomainAccess(deps.database, userId, storeId, 'edit');
  const replaced = await runInTenantContext(deps.database, scope.context, async (tx) => {
    const row = domainId ? await readDomainRow(tx, domainId) : null;
    if (row && row.status !== 'active') throw new DomainError('NOT_ACTIVE');
    await writeStorePrimaryHost(tx, storeId, row?.hostname ?? null);
    // The sender domain follows the primary address (P4-02c).
    return syncStoreSenderDomain(deps, tx, storeId, row?.hostname ?? null);
  });
  if (replaced) await deps.email.remove(replaced);
  return listStoreDomains(deps, userId, storeId);
}

/**
 * Checks the store's sender email records now ("Verify now" on the card), and keeps the
 * worker checking them for 7 more days.
 *
 * @param deps - The domains service's dependencies.
 * @param userId - Who asks (needs settings: edit).
 * @param storeId - The store.
 * @returns The sender domain after the check.
 * @throws DomainError `NOT_FOUND` (no custom primary domain), `FORBIDDEN`, `ARCHIVED`.
 * @see verifyStoreSenderDomainIn - the check.
 */
export async function verifyStoreSenderDomain(
  deps: Pick<DomainsDependencies, 'database' | 'dns' | 'email' | 'senderDns'>,
  userId: string,
  storeId: string,
): Promise<StoreSenderDomain> {
  const scope = await requireDomainAccess(deps.database, userId, storeId, 'edit');
  return runInTenantContext(deps.database, scope.context, (tx) =>
    verifyStoreSenderDomainIn(deps, tx, storeId),
  );
}

/**
 * Removes a domain from the store, the platform's registry and the SSL provider; when it was
 * the primary address, the free address takes its place.
 *
 * @param deps - The database and the SSL provider.
 * @param userId - Who removes it (needs settings: edit).
 * @param storeId - The store.
 * @param domainId - The domain.
 * @returns The removed domain's name.
 * @throws DomainError `NOT_FOUND`, `FORBIDDEN`, `ARCHIVED`.
 */
export async function removeStoreDomain(
  deps: Pick<DomainsDependencies, 'database' | 'ssl' | 'dns' | 'email' | 'senderDns'>,
  userId: string,
  storeId: string,
  domainId: string,
): Promise<string> {
  const scope = await requireDomainAccess(deps.database, userId, storeId, 'edit');
  const { row, sender } = await runInTenantContext(deps.database, scope.context, async (tx) => {
    const found = await readDomainRow(tx, domainId);
    await tx.delete(storeDomains).where(eq(storeDomains.id, found.id));
    await tx.delete(domainHostnames).where(eq(domainHostnames.hostname, found.hostname));
    if (scope.store.primaryHost !== found.hostname) return { row: found, sender: null };
    await writeStorePrimaryHost(tx, storeId, null);
    return { row: found, sender: await syncStoreSenderDomain(deps, tx, storeId, null) };
  });
  if (row.providerId) await deps.ssl.remove(row.providerId);
  if (sender) await deps.email.remove(sender);
  return row.hostname;
}

/**
 * Checks every pending domain the worker still watches, across stores (P3-08a): the list
 * comes from `list_pending_domains` (ids only), and each check runs in its store's context. A
 * failed check is logged and tried again on the next pass.
 *
 * @param deps - The domains service's dependencies.
 * @param log - Where failures go.
 * @returns How many domains became active.
 */
export async function checkPendingDomains(
  deps: Pick<DomainsDependencies, 'database' | 'dns' | 'ssl' | 'routing'>,
  log: (message: string) => void = console.error,
): Promise<number> {
  const pending = await deps.database.db.execute<{ store_id: string; domain_id: string }>(
    sql`select store_id, domain_id from list_pending_domains()`,
  );
  let activated = 0;
  for (const { store_id: storeId, domain_id: domainId } of pending) {
    try {
      const checked = await runInTenantContext(deps.database, { storeId }, async (tx) =>
        runDomainCheck(deps, tx, await readDomainRow(tx, domainId)),
      );
      if (checked.status === 'active') activated += 1;
    } catch (error) {
      log(`domain check ${domainId}: ${error instanceof Error ? error.message : String(error)}`);
    }
  }
  return activated;
}

/**
 * Lists the hosts the storefront serves for a store (ADR-0026): its free address and its
 * active domains, with the primary one and the store's language. A store shoppers cannot see
 * (still in setup, or archived) has none.
 *
 * @param client - The database client.
 * @param storeId - The store.
 * @param buildFreeHost - The store's free address host, from its subdomain.
 * @returns The hosts, empty for a store not public.
 */
export async function listStoreHosts(
  client: DatabaseClient,
  storeId: string,
  buildFreeHost: (subdomain: string) => string,
): Promise<StoreHostList> {
  return runInPublicStoreContext(client, storeId, async (tx) => {
    const [store] = await tx
      .select({
        subdomain: stores.subdomain,
        primaryHost: stores.primaryHost,
        defaultLanguage: stores.defaultLanguage,
      })
      .from(stores)
      .where(eq(stores.id, storeId));
    if (!store) return { primaryHost: '', defaultLocale: '', hosts: [] };
    const domains = await tx
      .select({ hostname: storeDomains.hostname })
      .from(storeDomains)
      .where(and(eq(storeDomains.storeId, storeId), eq(storeDomains.status, 'active')));
    const freeHost = buildFreeHost(store.subdomain);
    const active = domains.map((domain) => domain.hostname);
    const primaryHost =
      store.primaryHost && active.includes(store.primaryHost) ? store.primaryHost : freeHost;
    return {
      primaryHost,
      defaultLocale: store.defaultLanguage ?? 'ar',
      hosts: [freeHost, ...active],
    };
  });
}

/** Where a store's messages lead and who sends them (P4-09). */
export interface StoreMessageOrigin {
  /** The storefront's address on its primary host (no trailing slash). */
  readonly storeUrl: string;
  /** `hello@<domain>` once the store's sender domain is verified; else the platform sends. */
  readonly senderAddress: string | null;
}

/**
 * Reads where a store's messages lead (its primary host, as shoppers reach it) and the
 * address they come from (the store's own once its sender domain is verified, P4-02c).
 *
 * @param client - The database client.
 * @param storeId - The store.
 * @param buildStorefrontUrl - A free address's URL from its subdomain (its scheme and port).
 * @returns The origin, or `null` for a store shoppers cannot see.
 * @see listStoreHosts - the primary host.
 */
export async function readStoreMessageOrigin(
  client: DatabaseClient,
  storeId: string,
  buildStorefrontUrl: (subdomain: string) => string,
): Promise<StoreMessageOrigin | null> {
  const sample = new URL(buildStorefrontUrl('store'));
  const hosts = await listStoreHosts(
    client,
    storeId,
    (subdomain) => new URL(buildStorefrontUrl(subdomain)).hostname,
  );
  if (!hosts.primaryHost) return null;
  // The free address keeps the platform's scheme and port; a store's own domain is HTTPS.
  const storeUrl =
    hosts.primaryHost === hosts.hosts[0]
      ? `${sample.protocol}//${hosts.primaryHost}${sample.port ? `:${sample.port}` : ''}`
      : `https://${hosts.primaryHost}`;
  const [sender] = await runInTenantContext(client, { storeId }, (tx) =>
    tx
      .select({ domain: storeSenderDomains.domain, status: storeSenderDomains.status })
      .from(storeSenderDomains)
      .where(eq(storeSenderDomains.storeId, storeId)),
  );
  return {
    storeUrl,
    senderAddress:
      sender?.status === 'verified' ? `${DEFAULT_SENDER_LOCAL_PART}@${sender.domain}` : null,
  };
}

/** Seconds between the worker's passes over pending domains ("we check every few minutes"). */
const CHECK_SECONDS = 180;

/**
 * Starts the worker's domain checks: one pass now, then one every 3 minutes, over pending
 * domains and pending sender email domains (P4-02c); passes never overlap.
 *
 * @param deps - The domains service's dependencies.
 * @param log - Where failures go.
 * @returns Stops the checks, waiting for the pass in progress.
 * @see checkPendingDomains - one pass.
 */
export function startDomainChecker(
  deps: Pick<DomainsDependencies, 'database' | 'dns' | 'ssl' | 'routing' | 'email' | 'senderDns'>,
  log: (message: string) => void = console.error,
): () => Promise<void> {
  let running: Promise<unknown> = Promise.resolve();
  let busy = false;
  const runPass = (): void => {
    if (busy) return;
    busy = true;
    running = checkPendingDomains(deps, log)
      .then(() => checkPendingSenderDomains(deps, deps.database, log))
      .catch((error: unknown) => {
        log(`domain checks: ${error instanceof Error ? error.message : String(error)}`);
      })
      .finally(() => {
        busy = false;
      });
  };
  runPass();
  const timer = setInterval(runPass, CHECK_SECONDS * 1000);
  return async () => {
    clearInterval(timer);
    await running;
  };
}
