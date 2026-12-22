/**
 * Sender email authentication (P4-02c, screen 46 "توثيق بريد المرسل"): the domain a store's
 * email is sent from follows its primary custom domain; the provider gives its DKIM records;
 * the merchant adds SPF, DKIM and DMARC; the worker checks them for 7 days, and the card can
 * check now. Email goes out from the store's domain once it is verified (P4-09).
 * @module domains
 */
import { runInTenantContext, type DatabaseClient, type TenantTransaction } from '@zkzok/db';
import { eq, sql } from 'drizzle-orm';
import type { DomainServices, RecordState } from './checks.ts';
import { DOMAIN_LIMITS, DomainError } from './rules.ts';
import { storeSenderDomains, type SenderDomainStatus } from './schema.ts';
import {
  DEFAULT_SENDER_LOCAL_PART,
  describeSenderRecords,
  readSenderDomain,
  type SenderRecord,
} from './sender-rules.ts';

/** What the sender domain service needs. */
export type SenderDomainServices = Pick<DomainServices, 'dns' | 'email' | 'senderDns'>;

/** A sender record and what the last check found. */
export interface CheckedSenderRecord extends SenderRecord {
  readonly state: RecordState | 'unchecked';
}

/** A store's sender domain, as screen 46's card shows it. */
export interface StoreSenderDomain {
  readonly domain: string;
  /** The address order emails come from once verified (`hello@urbanthreads.com`). */
  readonly address: string;
  readonly status: SenderDomainStatus;
  readonly records: readonly CheckedSenderRecord[];
  readonly checkedAt: Date | null;
}

type SenderDomainRow = typeof storeSenderDomains.$inferSelect;

/**
 * Describes a sender domain for the card, each record with what the last check found.
 *
 * @param services - The platform's sending hosts.
 * @param row - The sender domain.
 * @returns The card's content.
 */
export function describeSenderDomain(
  services: Pick<SenderDomainServices, 'senderDns'>,
  row: SenderDomainRow,
): StoreSenderDomain {
  const found = { spf: row.spfFound, dkim: row.dkimFound, dmarc: row.dmarcFound };
  return {
    domain: row.domain,
    address: `${DEFAULT_SENDER_LOCAL_PART}@${row.domain}`,
    status: row.status,
    records: describeSenderRecords(row.domain, row.dkimRecords, services.senderDns).map(
      (record) => ({
        ...record,
        state: row.checkedAt ? (found[record.purpose] ? 'found' : 'missing') : 'unchecked',
      }),
    ),
    checkedAt: row.checkedAt,
  };
}

/**
 * Checks a sender domain once: its records in DNS, then, once all are there, the provider.
 *
 * @param services - DNS, the provider and the sending hosts.
 * @param tx - The store's transaction.
 * @param row - The sender domain.
 * @returns The sender domain as saved.
 */
async function runSenderDomainCheck(
  services: SenderDomainServices,
  tx: TenantTransaction,
  row: SenderDomainRow,
): Promise<SenderDomainRow> {
  const records = describeSenderRecords(row.domain, row.dkimRecords, services.senderDns);
  const states = await Promise.all(
    records.map((record) => services.dns.checkSenderRecord(record, services.senderDns)),
  );
  const isFound = (purpose: SenderRecord['purpose']) =>
    records.every((record, index) => record.purpose !== purpose || states[index] === 'found');
  const spfFound = isFound('spf');
  const dkimFound = isFound('dkim');
  const dmarcFound = isFound('dmarc');
  const verified =
    spfFound &&
    dkimFound &&
    dmarcFound &&
    (await services.email.readState(row.providerId)) === 'verified';
  const [saved] = await tx
    .update(storeSenderDomains)
    .set({
      spfFound,
      dkimFound,
      dmarcFound,
      status: verified ? 'verified' : 'pending',
      checkedAt: new Date(),
    })
    .where(eq(storeSenderDomains.storeId, row.storeId))
    .returning();
  return saved ?? row;
}

/**
 * Keeps a store's sender domain in step with its primary address, in the caller's
 * transaction: a custom domain's root gets a sender domain (registered at the provider and
 * checked at once); another root replaces it; the free address removes it.
 *
 * @param services - DNS, the provider and the sending hosts.
 * @param tx - The store's transaction.
 * @param storeId - The store.
 * @param primaryHost - The new primary custom domain, or `null` for the free address.
 * @returns The provider id of a sender domain that went, to remove after the commit.
 * @see setPrimaryStoreDomain - the caller.
 */
export async function syncStoreSenderDomain(
  services: SenderDomainServices,
  tx: TenantTransaction,
  storeId: string,
  primaryHost: string | null,
): Promise<string | null> {
  const [existing] = await tx
    .select()
    .from(storeSenderDomains)
    .where(eq(storeSenderDomains.storeId, storeId));
  const domain = primaryHost ? readSenderDomain(primaryHost) : null;
  if (existing?.domain === domain) return null;
  if (existing) await tx.delete(storeSenderDomains).where(eq(storeSenderDomains.storeId, storeId));
  if (domain) {
    const identity = await services.email.register(domain);
    const [row] = await tx
      .insert(storeSenderDomains)
      .values({
        storeId,
        domain,
        providerId: identity.id,
        dkimRecords: identity.dkim,
        checkUntil: new Date(Date.now() + DOMAIN_LIMITS.checkDays * 86_400_000),
      })
      .returning();
    if (row) await runSenderDomainCheck(services, tx, row);
  }
  return existing?.providerId ?? null;
}

/**
 * Reads a store's sender domain in its transaction.
 *
 * @param services - The sending hosts.
 * @param tx - The store's transaction.
 * @param storeId - The store.
 * @returns The card's content, or `null` while the free address is primary.
 */
export async function readStoreSenderDomain(
  services: Pick<SenderDomainServices, 'senderDns'>,
  tx: TenantTransaction,
  storeId: string,
): Promise<StoreSenderDomain | null> {
  const [row] = await tx
    .select()
    .from(storeSenderDomains)
    .where(eq(storeSenderDomains.storeId, storeId));
  return row ? describeSenderDomain(services, row) : null;
}

/**
 * Checks a store's sender domain now ("Verify now"), and keeps the worker checking it for 7
 * more days.
 *
 * @param services - DNS, the provider and the sending hosts.
 * @param tx - The store's transaction (settings: edit, checked by the caller).
 * @param storeId - The store.
 * @returns The sender domain after the check.
 * @throws DomainError `NOT_FOUND` while the free address is primary.
 */
export async function verifyStoreSenderDomainIn(
  services: SenderDomainServices,
  tx: TenantTransaction,
  storeId: string,
): Promise<StoreSenderDomain> {
  const [row] = await tx
    .select()
    .from(storeSenderDomains)
    .where(eq(storeSenderDomains.storeId, storeId));
  if (!row) throw new DomainError('NOT_FOUND');
  const checkUntil = new Date(Date.now() + DOMAIN_LIMITS.checkDays * 86_400_000);
  await tx
    .update(storeSenderDomains)
    .set({ checkUntil })
    .where(eq(storeSenderDomains.storeId, storeId));
  return describeSenderDomain(
    services,
    await runSenderDomainCheck(services, tx, { ...row, checkUntil }),
  );
}

/**
 * Checks every pending sender domain the worker still watches, across stores: the list comes
 * from `list_pending_sender_domains` (ids only), and each check runs in its store's context.
 *
 * @param services - DNS, the provider and the sending hosts.
 * @param database - The database client.
 * @param log - Where failures go.
 * @returns How many became verified.
 */
export async function checkPendingSenderDomains(
  services: SenderDomainServices,
  database: DatabaseClient,
  log: (message: string) => void = console.error,
): Promise<number> {
  const pending = await database.db.execute<{ store_id: string }>(
    sql`select store_id from list_pending_sender_domains()`,
  );
  let verified = 0;
  for (const { store_id: storeId } of pending) {
    try {
      const checked = await runInTenantContext(database, { storeId }, async (tx) => {
        const [row] = await tx
          .select()
          .from(storeSenderDomains)
          .where(eq(storeSenderDomains.storeId, storeId));
        return row ? runSenderDomainCheck(services, tx, row) : null;
      });
      if (checked?.status === 'verified') verified += 1;
    } catch (error) {
      log(
        `sender domain check ${storeId}: ${error instanceof Error ? error.message : String(error)}`,
      );
    }
  }
  return verified;
}
