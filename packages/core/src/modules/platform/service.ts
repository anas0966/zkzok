/**
 * The platform admin's services (P5-04, ADR-0029): who is platform staff, the merchants
 * across accounts, a store's business verification under review, and the platform's own
 * audit log. Reads across merchants go through the owner's functions (0084, 0085); each
 * store's data is read in that store's context through its module's services.
 * @module platform
 */
import type { DatabaseClient } from '@zkzok/db';
import { eq, sql } from 'drizzle-orm';
import type { PaymentSettingsDependencies } from '../checkout/index.ts';
import { recordAuditEvent, SYSTEM_AUDIT_ACTOR, type AuditAction } from '../audit/index.ts';
import { findUserIdByEmail } from '../identity/index.ts';
import type { MediaStorage } from '../media/index.ts';
import { readOrderUsageInContext, type StoreOrderUsage } from '../orders/index.ts';
import {
  approveStoreVerification,
  createVerificationDocumentLink,
  markVerificationDocument,
  readVerificationForReview,
  rejectStoreVerification,
  startVerificationReview,
  type DocumentKind,
  type VerificationReviewRecord,
} from '../verification/index.ts';
import {
  isPlatformAccessAllowed,
  PLATFORM_PAGE_SIZE,
  type MerchantTab,
  type PlatformAccess,
  type PlatformAction,
  type PlatformRole,
} from './catalog.ts';
import { PlatformError } from './errors.ts';
import { platformStaff } from './schema.ts';

/** A platform staff member as the admin sees themself. */
export interface PlatformStaffMember {
  readonly userId: string;
  readonly role: PlatformRole;
}

/** One action to write to the platform's audit log. */
export interface PlatformAuditEntry {
  readonly staffUserId: string | null;
  readonly action: PlatformAction;
  readonly targetType: 'store' | 'account' | 'staff' | 'plan';
  readonly targetId: string;
  readonly targetLabel: string;
  readonly reason?: string | null | undefined;
  readonly details?: Readonly<Record<string, string>> | undefined;
}

/** A merchant in the list (126). */
export interface PlatformMerchantRow {
  readonly accountId: string;
  readonly name: string;
  readonly ownerName: string | null;
  readonly ownerEmail: string | null;
  readonly storeCount: number;
  readonly plans: readonly string[];
  readonly countries: readonly string[];
  readonly createdAt: Date;
  readonly inTrial: boolean;
  readonly closed: boolean;
  readonly verificationStatuses: readonly string[];
}

/** A page of a platform list. */
export interface PlatformPage<Row> {
  readonly rows: readonly Row[];
  readonly total: number;
}

/** A store of a merchant (127). */
export interface PlatformMerchantStore {
  readonly storeId: string;
  readonly name: string;
  readonly subdomain: string;
  readonly primaryHost: string | null;
  readonly country: string;
  readonly plan: string | null;
  readonly trialEndsAt: Date | null;
  readonly archivedAt: Date | null;
  readonly createdAt: Date;
  readonly verificationStatus: string;
  readonly submittedAt: Date | null;
}

/** A merchant's page (127). */
export interface PlatformMerchant {
  readonly accountId: string;
  readonly name: string;
  readonly ownerName: string | null;
  readonly ownerEmail: string | null;
  readonly createdAt: Date;
  readonly stores: readonly PlatformMerchantStore[];
}

/** A store's verification under review (127b). */
export interface PlatformStoreReview {
  readonly storeId: string;
  readonly storeName: string;
  readonly accountId: string;
  readonly accountName: string;
  readonly verification: VerificationReviewRecord;
  readonly orderUsage: StoreOrderUsage;
}

/** One line of the platform's audit log (138). */
export interface PlatformAuditRow {
  readonly id: string;
  readonly createdAt: Date;
  readonly staffUserId: string | null;
  readonly staffName: string | null;
  readonly action: PlatformAction;
  readonly targetType: string;
  readonly targetId: string;
  readonly targetLabel: string;
  readonly reason: string | null;
}

/** What the review's services need: the database, the field cipher, the documents' storage. */
export interface PlatformReviewDependencies extends PaymentSettingsDependencies {
  readonly storage: MediaStorage;
}

/** A reviewer's decision on one document. */
export type PlatformDocumentDecision =
  { readonly approved: true } | { readonly approved: false; readonly reason: string };

/**
 * Turns a page number into the rows to skip.
 *
 * @param page - The page, from 1.
 * @returns The offset.
 */
export function readPageOffset(page: number): number {
  return (Math.max(1, Math.floor(page)) - 1) * PLATFORM_PAGE_SIZE;
}

/**
 * Narrows a search to `null` when blank.
 *
 * @param search - What was typed.
 * @returns The trimmed text, or `null`.
 */
function normalizeSearch(search: string | null | undefined): string | null {
  const text = search?.trim();
  return text ? text.slice(0, 100) : null;
}

/**
 * Checks that a person is active platform staff whose role allows the access. Refuses the
 * same way for a person who is not staff, a suspended one, or a role without the access.
 *
 * @param client - The database client.
 * @param userId - The signed-in person (a passkey session, checked by the caller).
 * @param access - What they want to do.
 * @returns The staff member.
 * @throws PlatformError `FORBIDDEN`.
 * @see isPlatformAccessAllowed - the roles' rights.
 */
export async function requirePlatformStaff(
  client: DatabaseClient,
  userId: string,
  access: PlatformAccess,
): Promise<PlatformStaffMember> {
  const [row] = await client.db.execute<{ role: PlatformRole; suspended: boolean }>(
    sql`select role, suspended from read_platform_staff(${userId})`,
  );
  if (!row || row.suspended || !isPlatformAccessAllowed(row.role, access)) {
    throw new PlatformError('FORBIDDEN');
  }
  return { userId, role: row.role };
}

/**
 * Writes one action to the platform's audit log, which keeps it as written.
 *
 * @param client - The database client.
 * @param entry - The action.
 * @returns Resolves once written.
 * @see listPlatformAuditEvents - reading the log (138).
 */
export async function recordPlatformAudit(
  client: DatabaseClient,
  entry: PlatformAuditEntry,
): Promise<void> {
  await client.db.execute(sql`select record_platform_audit(
    ${entry.staffUserId}, ${entry.action}, ${entry.targetType}, ${entry.targetId},
    ${entry.targetLabel}, ${entry.reason ?? null}, ${JSON.stringify(entry.details ?? {})}::jsonb)`);
}

/**
 * Lists the platform's audit log, newest first (138), for any staff member.
 *
 * @param client - The database client.
 * @param userId - Who reads.
 * @param filter - A search (target, staff, reason), an action, and the page.
 * @returns The page.
 * @throws PlatformError `FORBIDDEN`.
 * @see recordPlatformAudit - writing it.
 */
export async function listPlatformAuditEvents(
  client: DatabaseClient,
  userId: string,
  filter: {
    readonly search?: string | null | undefined;
    readonly action?: PlatformAction | null | undefined;
    readonly page: number;
  },
): Promise<PlatformPage<PlatformAuditRow>> {
  await requirePlatformStaff(client, userId, 'read');
  const rows = await client.db.execute<{
    id: string;
    created_at: string;
    staff_user_id: string | null;
    staff_name: string | null;
    action: PlatformAction;
    target_type: string;
    target_id: string;
    target_label: string;
    reason: string | null;
    total: string;
  }>(sql`select * from list_platform_audit_events(
    ${normalizeSearch(filter.search)}, ${filter.action ?? null},
    ${PLATFORM_PAGE_SIZE}, ${readPageOffset(filter.page)})`);
  return {
    total: Number(rows[0]?.total ?? 0),
    rows: rows.map((row) => ({
      id: row.id,
      createdAt: new Date(row.created_at),
      staffUserId: row.staff_user_id,
      staffName: row.staff_name,
      action: row.action,
      targetType: row.target_type,
      targetId: row.target_id,
      targetLabel: row.target_label,
      reason: row.reason,
    })),
  };
}

/**
 * Lists the merchants (126): accounts with their owner, stores, plans, countries and
 * verifications, newest first.
 *
 * @param client - The database client.
 * @param userId - Who reads.
 * @param filter - A search (name or owner email), the tab, and the page.
 * @returns The page.
 * @throws PlatformError `FORBIDDEN`.
 * @see findPlatformMerchant - one merchant.
 */
export async function listPlatformMerchants(
  client: DatabaseClient,
  userId: string,
  filter: {
    readonly search?: string | null | undefined;
    readonly tab: MerchantTab;
    readonly page: number;
  },
): Promise<PlatformPage<PlatformMerchantRow>> {
  await requirePlatformStaff(client, userId, 'read');
  const rows = await client.db.execute<{
    account_id: string;
    name: string;
    owner_name: string | null;
    owner_email: string | null;
    store_count: number;
    plans: string[];
    countries: string[];
    created_at: string;
    in_trial: boolean;
    closed: boolean;
    verification_statuses: string[];
    total: string;
  }>(sql`select * from list_platform_merchants(
    ${normalizeSearch(filter.search)}, ${filter.tab},
    ${PLATFORM_PAGE_SIZE}, ${readPageOffset(filter.page)})`);
  return {
    total: Number(rows[0]?.total ?? 0),
    rows: rows.map((row) => ({
      accountId: row.account_id,
      name: row.name,
      ownerName: row.owner_name,
      ownerEmail: row.owner_email,
      storeCount: row.store_count,
      plans: row.plans,
      countries: row.countries,
      createdAt: new Date(row.created_at),
      inTrial: row.in_trial,
      closed: row.closed,
      verificationStatuses: row.verification_statuses,
    })),
  };
}

/**
 * Reads one merchant (127): its owner and its stores with their verification.
 *
 * @param client - The database client.
 * @param userId - Who reads.
 * @param accountId - The merchant's account.
 * @returns The merchant, or `null` when there is no such account.
 * @throws PlatformError `FORBIDDEN`.
 * @see listPlatformMerchants - the list.
 */
export async function findPlatformMerchant(
  client: DatabaseClient,
  userId: string,
  accountId: string,
): Promise<PlatformMerchant | null> {
  await requirePlatformStaff(client, userId, 'read');
  const [merchant] = await client.db.execute<{
    account_id: string;
    name: string;
    owner_name: string | null;
    owner_email: string | null;
    created_at: string;
  }>(sql`select * from read_platform_merchant(${accountId})`);
  if (!merchant) return null;
  const stores = await client.db.execute<{
    store_id: string;
    name: string;
    subdomain: string;
    primary_host: string | null;
    country: string;
    plan: string | null;
    trial_ends_at: string | null;
    archived_at: string | null;
    created_at: string;
    verification_status: string;
    submitted_at: string | null;
  }>(sql`select * from list_platform_merchant_stores(${accountId})`);
  const toDate = (value: string | null) => (value === null ? null : new Date(value));
  return {
    accountId: merchant.account_id,
    name: merchant.name,
    ownerName: merchant.owner_name,
    ownerEmail: merchant.owner_email,
    createdAt: new Date(merchant.created_at),
    stores: stores.map((store) => ({
      storeId: store.store_id,
      name: store.name,
      subdomain: store.subdomain,
      primaryHost: store.primary_host,
      country: store.country,
      plan: store.plan,
      trialEndsAt: toDate(store.trial_ends_at),
      archivedAt: toDate(store.archived_at),
      createdAt: new Date(store.created_at),
      verificationStatus: store.verification_status,
      submittedAt: toDate(store.submitted_at),
    })),
  };
}

/**
 * Reads which account a store belongs to and their names.
 *
 * @param client - The database client.
 * @param storeId - The store.
 * @returns The names and the account.
 * @throws PlatformError `NOT_FOUND`.
 */
async function requirePlatformStore(
  client: DatabaseClient,
  storeId: string,
): Promise<{ storeName: string; accountId: string; accountName: string }> {
  const [row] = await client.db.execute<{ account_id: string; account_name: string; name: string }>(
    sql`select account_id, account_name, name from read_platform_store(${storeId})`,
  );
  if (!row) throw new PlatformError('NOT_FOUND');
  return { storeName: row.name, accountId: row.account_id, accountName: row.account_name };
}

/**
 * Reads a store's verification for review (127b): the business, the owners, the documents,
 * the bank account masked, and the month's orders against the limit.
 *
 * @param deps - The database and the field cipher.
 * @param userId - Who reads.
 * @param storeId - The store.
 * @returns The review.
 * @throws PlatformError `FORBIDDEN`, `NOT_FOUND`.
 * @see readVerificationForReview - the verification's read.
 */
export async function readPlatformStoreReview(
  deps: PaymentSettingsDependencies,
  userId: string,
  storeId: string,
): Promise<PlatformStoreReview> {
  await requirePlatformStaff(deps.database, userId, 'read');
  const store = await requirePlatformStore(deps.database, storeId);
  return {
    storeId,
    ...store,
    verification: await readVerificationForReview(deps, storeId),
    orderUsage: await readOrderUsageInContext(deps.database, { storeId }),
  };
}

/**
 * Runs one reviewer action on a store's verification and logs it: the staff check, the
 * action, then the audit line naming the store.
 *
 * @param client - The database client.
 * @param userId - The reviewer.
 * @param storeId - The store.
 * @param entry - The log line's action, reason and details.
 * @param action - What to do once allowed.
 * @param storeAction - The line for the store's own log, when the merchant should see it.
 * @returns What the action returns.
 * @throws PlatformError `FORBIDDEN`, `NOT_FOUND`; whatever the action throws.
 */
async function runReviewAction<T>(
  client: DatabaseClient,
  userId: string,
  storeId: string,
  entry: Pick<PlatformAuditEntry, 'action' | 'reason' | 'details'>,
  action: () => Promise<T>,
  storeAction?: AuditAction,
): Promise<T> {
  await requirePlatformStaff(client, userId, 'review');
  const store = await requirePlatformStore(client, storeId);
  const result = await action();
  await recordPlatformAudit(client, {
    ...entry,
    staffUserId: userId,
    targetType: 'store',
    targetId: storeId,
    targetLabel: `${store.accountName} · ${store.storeName}`,
  });
  // The outcome in the store's own log too (P5-14), by "System": the merchant never sees
  // which reviewer decided.
  if (storeAction) {
    await recordAuditEvent(client, SYSTEM_AUDIT_ACTOR, {
      accountId: store.accountId,
      storeIds: [storeId],
      action: storeAction,
      ...(entry.reason ? { details: { reason: entry.reason } } : {}),
    });
  }
  return result;
}

/**
 * Takes a submitted verification into review (127b: "Start review").
 *
 * @param client - The database client.
 * @param userId - The reviewer (ops or risk).
 * @param storeId - The store.
 * @returns Resolves once in review and logged.
 * @throws PlatformError `FORBIDDEN`, `NOT_FOUND`; VerificationError `INVALID_STATE`.
 * @see startVerificationReview - the verification's change.
 */
export async function startPlatformReview(
  client: DatabaseClient,
  userId: string,
  storeId: string,
): Promise<void> {
  await runReviewAction(client, userId, storeId, { action: 'verification.reviewStarted' }, () =>
    startVerificationReview(client, storeId),
  );
}

/**
 * Approves or rejects one document (127b), the rejection with the reason the merchant reads.
 *
 * @param client - The database client.
 * @param userId - The reviewer (ops or risk).
 * @param storeId - The store.
 * @param kind - The document.
 * @param decision - Approved, or rejected with its reason.
 * @returns Resolves once decided and logged.
 * @throws PlatformError `FORBIDDEN`, `NOT_FOUND`; VerificationError `INVALID_STATE`,
 *   `VALIDATION` on `reason`.
 * @see markVerificationDocument - the verification's change.
 */
export async function markPlatformDocument(
  client: DatabaseClient,
  userId: string,
  storeId: string,
  kind: DocumentKind,
  decision: PlatformDocumentDecision,
): Promise<void> {
  await runReviewAction(
    client,
    userId,
    storeId,
    {
      action: decision.approved ? 'verification.documentApproved' : 'verification.documentRejected',
      reason: decision.approved ? null : decision.reason.trim(),
      details: { document: kind },
    },
    () => markVerificationDocument(client, storeId, kind, decision),
  );
}

/**
 * Verifies the store once everything is approved (127b: "Verify store").
 *
 * @param client - The database client.
 * @param userId - The reviewer (ops or risk).
 * @param storeId - The store.
 * @returns Resolves once verified and logged.
 * @throws PlatformError `FORBIDDEN`, `NOT_FOUND`; VerificationError `INVALID_STATE`,
 *   `INCOMPLETE`.
 * @see approveStoreVerification - the verification's change.
 */
export async function approvePlatformVerification(
  client: DatabaseClient,
  userId: string,
  storeId: string,
): Promise<void> {
  await runReviewAction(
    client,
    userId,
    storeId,
    { action: 'verification.approved' },
    () => approveStoreVerification(client, storeId),
    'payments.verificationApproved',
  );
}

/**
 * Rejects the store's verification with its reason (127b: "Reject verification…").
 *
 * @param client - The database client.
 * @param userId - The reviewer (ops or risk).
 * @param storeId - The store.
 * @param reason - Why, shown to the merchant.
 * @returns Resolves once rejected and logged.
 * @throws PlatformError `FORBIDDEN`, `NOT_FOUND`; VerificationError `INVALID_STATE`,
 *   `VALIDATION` on `reason`.
 * @see rejectStoreVerification - the verification's change.
 */
export async function rejectPlatformVerification(
  client: DatabaseClient,
  userId: string,
  storeId: string,
  reason: string,
): Promise<void> {
  await runReviewAction(
    client,
    userId,
    storeId,
    { action: 'verification.rejected', reason: reason.trim() },
    () => rejectStoreVerification(client, storeId, reason),
    'payments.verificationRejected',
  );
}

/**
 * Opens one document for the reviewer: a link that works five minutes, each view logged.
 *
 * @param deps - The database and the documents' storage.
 * @param userId - The reviewer (ops or risk).
 * @param storeId - The store.
 * @param kind - The document.
 * @returns The link and the file's name.
 * @throws PlatformError `FORBIDDEN`, `NOT_FOUND`; VerificationError `NOT_FOUND`.
 * @see createVerificationDocumentLink - signing the link.
 */
export async function openPlatformDocument(
  deps: Pick<PlatformReviewDependencies, 'database' | 'storage'>,
  userId: string,
  storeId: string,
  kind: DocumentKind,
): Promise<{ readonly url: string; readonly fileName: string }> {
  return runReviewAction(
    deps.database,
    userId,
    storeId,
    { action: 'verification.documentViewed', details: { document: kind } },
    () => createVerificationDocumentLink(deps.database, deps.storage, storeId, kind),
  );
}

/**
 * Adds a platform staff member, or gives a suspended one their access back with a role (the
 * `platform:staff` command). Runs over the owner's connection: the app role cannot write
 * the staff table.
 *
 * @param ownerClient - The database client over the owner role.
 * @param email - The person's sign-in email; they must already have an account.
 * @param role - Their role.
 * @returns The staff member.
 * @throws PlatformError `NOT_FOUND` when no account has that email.
 * @see revokePlatformStaff - taking the access away.
 */
export async function addPlatformStaff(
  ownerClient: DatabaseClient,
  email: string,
  role: PlatformRole,
): Promise<PlatformStaffMember> {
  const userId = await findUserIdByEmail(ownerClient.db, email);
  if (!userId) throw new PlatformError('NOT_FOUND');
  await ownerClient.db
    .insert(platformStaff)
    .values({ userId, role })
    .onConflictDoUpdate({ target: platformStaff.userId, set: { role, suspendedAt: null } });
  await recordPlatformAudit(ownerClient, {
    staffUserId: null,
    action: 'staff.added',
    targetType: 'staff',
    targetId: userId,
    targetLabel: email.trim().toLowerCase(),
    details: { role },
  });
  return { userId, role };
}

/**
 * Suspends a platform staff member: their next request to the platform admin is refused.
 *
 * @param ownerClient - The database client over the owner role.
 * @param email - The person's sign-in email.
 * @returns Resolves once suspended and logged.
 * @throws PlatformError `NOT_FOUND` when they are not staff.
 * @see addPlatformStaff - adding them.
 */
export async function revokePlatformStaff(
  ownerClient: DatabaseClient,
  email: string,
): Promise<void> {
  const userId = await findUserIdByEmail(ownerClient.db, email);
  const updated = userId
    ? await ownerClient.db
        .update(platformStaff)
        .set({ suspendedAt: new Date() })
        .where(eq(platformStaff.userId, userId))
        .returning({ id: platformStaff.id })
    : [];
  if (!userId || updated.length === 0) throw new PlatformError('NOT_FOUND');
  await recordPlatformAudit(ownerClient, {
    staffUserId: null,
    action: 'staff.suspended',
    targetType: 'staff',
    targetId: userId,
    targetLabel: email.trim().toLowerCase(),
  });
}
