// The platform admin's services against the real test database and storage
// (docs/tasks/P5-04-platform-admin.md): only active staff, by role; the merchants across
// accounts; a submitted verification reviewed document by document and verified; five-minute
// document links; every decision and view in the platform's log, which keeps it as written.
import { closeDatabaseClient, createDatabaseClient, readDatabaseConfig } from '@zkzok/db';
import { sql } from 'drizzle-orm';
import { afterAll, describe, expect, it } from 'vitest';
import { createLocalFieldCipher } from '../src/field-cipher.ts';
import { listAuditEvents } from '../src/modules/audit/index.ts';
import {
  PlatformError,
  addPlatformStaff,
  approvePlatformVerification,
  markPlatformDocument,
  findPlatformMerchant,
  listPlatformAuditEvents,
  listPlatformMerchants,
  openPlatformDocument,
  readPlatformStoreReview,
  rejectPlatformVerification,
  requirePlatformStaff,
  startPlatformReview,
  revokePlatformStaff,
  type PlatformRole,
} from '../src/modules/platform/index.ts';
import { VerificationError, submitStoreVerification } from '../src/modules/verification/index.ts';
import { createPerson } from './identity-harness.ts';
import { storage } from './media-harness.ts';
import { client, createCatalogStore } from './store-harness.ts';
import { fillVerification, uploadDocument } from './verification-harness.ts';

const config = readDatabaseConfig({
  DATABASE_URL: process.env['TEST_DATABASE_URL'],
  DATABASE_OWNER_URL: process.env['TEST_DATABASE_OWNER_URL'],
});
const ownerClient = createDatabaseClient(config.DATABASE_OWNER_URL, {
  applicationName: 'platform-test-owner',
});
afterAll(async () => {
  await closeDatabaseClient(ownerClient);
});
// Drizzle wraps the database's refusal; the trigger's message is its cause.
const APPEND_ONLY = { cause: { message: 'platform_audit_events is append-only' } };
const deps = { database: client, cipher: createLocalFieldCipher(Buffer.alloc(32, 9)), storage };

/**
 * Adds a new person as platform staff with a role.
 *
 * @param role - Their role.
 * @returns The person.
 */
async function createStaff(role: PlatformRole): Promise<{ userId: string; email: string }> {
  const person = await createPerson({ name: `Platform ${role}` });
  await addPlatformStaff(ownerClient, person.email, role);
  return person;
}

/**
 * Runs a call and returns the refusal's code.
 *
 * @param work - The call.
 * @returns The code.
 */
async function catchRefusalCode(work: Promise<unknown>): Promise<string> {
  try {
    await work;
  } catch (error) {
    if (error instanceof PlatformError || error instanceof VerificationError) return error.code;
    throw error;
  }
  throw new Error('expected a refusal');
}

/**
 * Reads the newest "Payments" line of a store's activity log, as its owner sees it.
 *
 * @param owner - The store's owner.
 * @param accountId - Its account.
 * @returns The line.
 */
async function readStoreLogLine(owner: string, accountId: string) {
  const log = await listAuditEvents(client, owner, accountId, {
    visibleStoreIds: null,
    category: 'payments',
    limit: 1,
  });
  return log.events[0];
}

/**
 * Fills and submits a company's verification.
 *
 * @returns The store, its owner and account.
 */
async function submitVerification(): Promise<{
  owner: string;
  storeId: string;
  accountId: string;
}> {
  const store = await fillVerification();
  await submitStoreVerification(client, store.owner, store.storeId);
  return store;
}

describe('platform staff', () => {
  it('refuses alike a person who is not staff and a suspended one; finance only reads', async () => {
    const stranger = await createPerson();
    expect(await catchRefusalCode(requirePlatformStaff(client, stranger.userId, 'read'))).toBe(
      'FORBIDDEN',
    );
    const finance = await createStaff('finance');
    await expect(requirePlatformStaff(client, finance.userId, 'read')).resolves.toEqual({
      userId: finance.userId,
      role: 'finance',
    });
    expect(await catchRefusalCode(requirePlatformStaff(client, finance.userId, 'review'))).toBe(
      'FORBIDDEN',
    );
    const ops = await createStaff('ops');
    await expect(requirePlatformStaff(client, ops.userId, 'review')).resolves.toMatchObject({
      role: 'ops',
    });
    await revokePlatformStaff(ownerClient, ops.email);
    expect(await catchRefusalCode(requirePlatformStaff(client, ops.userId, 'read'))).toBe(
      'FORBIDDEN',
    );
    // Adding them again gives the access back.
    await addPlatformStaff(ownerClient, ops.email, 'risk');
    await expect(requirePlatformStaff(client, ops.userId, 'review')).resolves.toMatchObject({
      role: 'risk',
    });
    const log = await listPlatformAuditEvents(client, finance.userId, {
      search: ops.email,
      page: 1,
    });
    expect(log.rows.map((row) => row.action)).toEqual([
      'staff.added',
      'staff.suspended',
      'staff.added',
    ]);
  });

  it('refuses an unknown email, and keeps the staff table and the log from the app role', async () => {
    expect(
      await catchRefusalCode(addPlatformStaff(ownerClient, 'nobody@example.test', 'ops')),
    ).toBe('NOT_FOUND');
    expect(await catchRefusalCode(revokePlatformStaff(ownerClient, 'nobody@example.test'))).toBe(
      'NOT_FOUND',
    );
    await createStaff('ops');
    // Row-level security with no policy: the app role reads nothing and writes nothing.
    expect(await client.db.execute(sql`select * from platform_staff`)).toHaveLength(0);
    expect(await client.db.execute(sql`select * from platform_audit_events`)).toHaveLength(0);
    await expect(
      client.db.execute(sql`insert into platform_staff (user_id, role) values (uuidv7(), 'ops')`),
    ).rejects.toThrow();
    // The log is kept as written, even by its owner.
    await expect(
      ownerClient.db.execute(sql`update platform_audit_events set reason = 'changed'`),
    ).rejects.toMatchObject(APPEND_ONLY);
    await expect(
      ownerClient.db.execute(sql`delete from platform_audit_events`),
    ).rejects.toMatchObject(APPEND_ONLY);
  });
});

describe('the merchants', () => {
  it('lists accounts by tab and finds them by a store’s subdomain', async () => {
    const reader = await createStaff('finance');
    const { accountId } = await submitVerification();
    const merchant = await findPlatformMerchant(client, reader.userId, accountId);
    const store = merchant?.stores[0];
    expect(store).toMatchObject({ verificationStatus: 'submitted' });
    const search = store?.subdomain ?? '';
    const inReview = await listPlatformMerchants(client, reader.userId, {
      search,
      tab: 'verification',
      page: 1,
    });
    expect(inReview.rows.map((row) => row.accountId)).toEqual([accountId]);
    expect(inReview.rows[0]).toMatchObject({ storeCount: 1, verificationStatuses: ['submitted'] });
    const closed = await listPlatformMerchants(client, reader.userId, {
      search,
      tab: 'closed',
      page: 1,
    });
    expect(closed.total).toBe(0);
    // A store that never submitted is not in the verification tab.
    const other = await createCatalogStore();
    const otherMerchant = await findPlatformMerchant(client, reader.userId, other.accountId);
    const waiting = await listPlatformMerchants(client, reader.userId, {
      search: otherMerchant?.stores[0]?.subdomain,
      tab: 'verification',
      page: 1,
    });
    expect(waiting.total).toBe(0);
    expect(await findPlatformMerchant(client, reader.userId, crypto.randomUUID())).toBeNull();
    const stranger = await createPerson();
    expect(
      await catchRefusalCode(
        listPlatformMerchants(client, stranger.userId, { tab: 'all', page: 1 }),
      ),
    ).toBe('FORBIDDEN');
  });
});

describe('the verification review', () => {
  it('reviews document by document, logs each step, and verifies the store', async () => {
    const reviewer = await createStaff('ops');
    const finance = await createStaff('finance');
    const { owner, storeId, accountId } = await submitVerification();

    const review = await readPlatformStoreReview(deps, finance.userId, storeId);
    expect(review).toMatchObject({
      storeName: 'Urban Threads',
      orderUsage: { ordersThisMonth: 0 },
    });
    expect(review.verification.status).toBe('submitted');
    expect(review.verification.documents).toHaveLength(4);
    expect(review.verification.bankAccount).toEqual({
      bankName: 'Arab Bank PLC',
      ibanMasked: expect.stringContaining('0302') as string,
    });
    expect(review.orderUsage.limit).toBeGreaterThan(0);

    // Finance reads; it neither decides nor opens documents.
    expect(await catchRefusalCode(startPlatformReview(client, finance.userId, storeId))).toBe(
      'FORBIDDEN',
    );
    expect(
      await catchRefusalCode(openPlatformDocument(deps, finance.userId, storeId, 'articles')),
    ).toBe('FORBIDDEN');

    await startPlatformReview(client, reviewer.userId, storeId);
    const link = await openPlatformDocument(deps, reviewer.userId, storeId, 'articles');
    expect(link.fileName).toBe('articles.pdf');
    expect(link.url).toContain('X-Amz-Expires=300');
    expect((await fetch(link.url)).ok).toBe(true);

    // A rejection needs its reason; the store waits for a new copy.
    expect(
      await catchRefusalCode(
        markPlatformDocument(client, reviewer.userId, storeId, 'articles', {
          approved: false,
          reason: ' ',
        }),
      ),
    ).toBe('VALIDATION');
    await markPlatformDocument(client, reviewer.userId, storeId, 'articles', {
      approved: false,
      reason: 'The text is blurry.',
    });
    expect(
      (await readPlatformStoreReview(deps, reviewer.userId, storeId)).verification.status,
    ).toBe('actionNeeded');
    expect(
      await catchRefusalCode(approvePlatformVerification(client, reviewer.userId, storeId)),
    ).toBe('INVALID_STATE');
    await uploadDocument(owner, storeId, 'articles');
    // The new copy sends it back to the queue: the review starts again.
    await startPlatformReview(client, reviewer.userId, storeId);

    for (const kind of ['commercialRegistration', 'addressProof', 'articles'] as const) {
      await markPlatformDocument(client, reviewer.userId, storeId, kind, { approved: true });
    }
    // Not yet: the bank letter is still to review.
    expect(
      await catchRefusalCode(approvePlatformVerification(client, reviewer.userId, storeId)),
    ).toBe('INCOMPLETE');
    await markPlatformDocument(client, reviewer.userId, storeId, 'bankLetter', {
      approved: true,
    });
    await approvePlatformVerification(client, reviewer.userId, storeId);
    expect(
      (await readPlatformStoreReview(deps, reviewer.userId, storeId)).verification.status,
    ).toBe('verified');
    // The merchant's own log has the outcome, not the reviewer's name (P5-14).
    expect(await readStoreLogLine(owner, accountId)).toMatchObject({
      action: 'payments.verificationApproved',
      actorType: 'system',
      actorName: '',
      storeIds: [storeId],
    });

    const log = await listPlatformAuditEvents(client, finance.userId, {
      search: 'Urban Threads',
      page: 1,
    });
    const mine = log.rows.filter((row) => row.targetId === storeId).reverse();
    expect(mine.map((row) => [row.action, row.staffName, row.reason])).toEqual([
      ['verification.reviewStarted', 'Platform ops', null],
      ['verification.documentViewed', 'Platform ops', null],
      ['verification.documentRejected', 'Platform ops', 'The text is blurry.'],
      ['verification.reviewStarted', 'Platform ops', null],
      ['verification.documentApproved', 'Platform ops', null],
      ['verification.documentApproved', 'Platform ops', null],
      ['verification.documentApproved', 'Platform ops', null],
      ['verification.documentApproved', 'Platform ops', null],
      ['verification.approved', 'Platform ops', null],
    ]);
    const approvals = await listPlatformAuditEvents(client, finance.userId, {
      action: 'verification.approved',
      search: 'Urban Threads',
      page: 1,
    });
    expect(approvals.rows.every((row) => row.action === 'verification.approved')).toBe(true);
  });

  it('rejects a verification with its reason', async () => {
    const reviewer = await createStaff('risk');
    const { storeId, owner, accountId } = await submitVerification();
    await startPlatformReview(client, reviewer.userId, storeId);
    expect(
      await catchRefusalCode(rejectPlatformVerification(client, reviewer.userId, storeId, '')),
    ).toBe('VALIDATION');
    await rejectPlatformVerification(
      client,
      reviewer.userId,
      storeId,
      'Not a registered business.',
    );
    const review = await readPlatformStoreReview(deps, reviewer.userId, storeId);
    expect(review.verification).toMatchObject({
      status: 'rejected',
      reviewNote: 'Not a registered business.',
    });
    expect(await readStoreLogLine(owner, accountId)).toMatchObject({
      action: 'payments.verificationRejected',
      details: { reason: 'Not a registered business.' },
    });
    expect(
      await catchRefusalCode(readPlatformStoreReview(deps, reviewer.userId, crypto.randomUUID())),
    ).toBe('NOT_FOUND');
  });
});
