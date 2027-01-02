// The audit log: masking, recording in the action's transaction, append-only rows, reading
// with filters and a cursor, and security events (docs/tasks/P1-07-audit-log.md).
import { randomUUID } from 'node:crypto';
import { runInTenantContext } from '@zkzok/db';
import { findUnprotectedTables } from '@zkzok/db/testing';
import { count, eq } from 'drizzle-orm';
import { afterAll, describe, expect, it } from 'vitest';
import {
  AUDIT_ACTIONS,
  AUDIT_CATEGORIES,
  auditEvents,
  listAuditEvents,
  maskIpAddress,
  listAuditCategoryActions,
  readAuditCategory,
  recordAuditEvent,
  recordUserSecurityEvent,
  runAudited,
  type AuditActor,
} from '../src/modules/audit/index.ts';
import { createAccountForOwner } from '../src/modules/accounts/index.ts';
import { users } from '../src/modules/identity/index.ts';
import { createRole, roles } from '../src/modules/permissions/index.ts';
import { createStore } from '../src/modules/stores/index.ts';
import {
  callAuth,
  client,
  closeIdentityHarness,
  createVerifiedUser,
  newEmail,
  securityEvents,
  waitForSecurityEvent,
} from './identity-harness.ts';

afterAll(async () => {
  await closeIdentityHarness();
});

/** An actor for direct writes. */
const ACTOR: AuditActor = {
  type: 'user',
  userId: null,
  name: 'Tester',
  source: 'web',
  ipMasked: null,
};

// An owner with a store; the account and store ids.
async function createAccountWithStore(owner: string = randomUUID()) {
  const store = await createStore(client, owner, {
    name: 'Audit Store',
    subdomain: `audit-${randomUUID().slice(0, 8)}`,
    industry: 'fashion',
    country: 'JO',
    sellingStage: 'starting',
  });
  return { owner, accountId: store.accountId, storeId: store.id };
}

// Counts an account's events.
async function countEvents(accountId: string): Promise<number> {
  const [row] = await runInTenantContext(client, { accountId }, (tx) =>
    tx.select({ n: count() }).from(auditEvents).where(eq(auditEvents.accountId, accountId)),
  );
  return row?.n ?? 0;
}

describe('maskIpAddress', () => {
  it.each([
    ['94.249.12.7', '94.249.x.x'],
    ['::ffff:203.0.113.9', '203.0.x.x'],
    ['2001:db8:85a3::8a2e:370:7334', '2001:db8:x'],
    ['not an address', null],
    [null, null],
  ])('%s → %s', (ip, masked) => {
    expect(maskIpAddress(ip)).toBe(masked);
  });

  it('reads the category from the action', () => {
    expect(readAuditCategory('team.invited')).toBe('team');
    expect(readAuditCategory('security.signInFailed')).toBe('security');
    // Areas that had no type of their own keep their stored name (P5-14).
    expect(readAuditCategory('store.appInstalled')).toBe('apps');
    expect(readAuditCategory('store.cardSaved')).toBe('billing');
    expect(readAuditCategory('billing.invoicePaid')).toBe('billing');
    expect(readAuditCategory('store.detailsUpdated')).toBe('store');
  });

  it('lists each type’s actions, every action in exactly one type', () => {
    expect(listAuditCategoryActions('payments')).toEqual([
      'store.paymentsChanged',
      'store.verificationUpdated',
      'store.verificationSubmitted',
      'payments.verificationApproved',
      'payments.verificationRejected',
      'payments.disputeOpened',
    ]);
    expect(listAuditCategoryActions('store')).not.toContain('store.planChosen');
    const all = AUDIT_CATEGORIES.flatMap((category) => listAuditCategoryActions(category));
    expect([...all].sort()).toEqual([...AUDIT_ACTIONS].sort());
  });
});

describe('recording in the action’s transaction', () => {
  it('keeps the action and its event together, or neither', async () => {
    const { owner, accountId } = await createAccountWithStore();
    const origin = { userId: owner, name: 'Rania', ip: '94.249.12.7' };
    const input = {
      name: `Audited ${randomUUID().slice(0, 6)}`,
      permissions: { orders: { level: 'view' as const, export: false } },
      limits: { hideCustomerContact: false, refundApprovalThresholdUsd: null },
    };
    const role = await runAudited(
      client,
      origin,
      (tx) => createRole(tx, owner, accountId, input),
      (created) => ({ accountId, action: 'role.created', details: { roleName: created.name } }),
    );
    const page = await listAuditEvents(client, owner, accountId, {
      visibleStoreIds: null,
      limit: 10,
    });
    expect(page.events[0]).toMatchObject({
      action: 'role.created',
      category: 'role',
      actorUserId: owner,
      actorName: 'Rania',
      ipMasked: '94.249.x.x',
      source: 'web',
      details: { roleName: role.name },
    });

    // The event cannot be written: the role is rolled back too.
    const before = await countEvents(accountId);
    const name = `Lost ${randomUUID().slice(0, 6)}`;
    await expect(
      runAudited(
        client,
        origin,
        (tx) => createRole(tx, owner, accountId, { ...input, name }),
        () => ({ accountId: randomUUID(), action: 'role.created' }),
      ),
    ).rejects.toThrow();
    const lost = await runInTenantContext(client, { accountId }, (tx) =>
      tx.select().from(roles).where(eq(roles.name, name)),
    );
    expect(lost).toEqual([]);
    // The action fails: no event either.
    await expect(
      runAudited(
        client,
        origin,
        (tx) => createRole(tx, owner, accountId, { ...input, name: role.name }),
        () => ({ accountId, action: 'role.created' }),
      ),
    ).rejects.toThrow();
    expect(await countEvents(accountId)).toBe(before);
  });
});

describe('the log itself', () => {
  it('cannot be changed or deleted, and stays inside its account', async () => {
    const a = await createAccountWithStore();
    const b = await createAccountWithStore();
    await recordAuditEvent(client, ACTOR, { accountId: a.accountId, action: 'store.created' });
    await expect(
      runInTenantContext(client, { accountId: a.accountId }, (tx) =>
        tx
          .update(auditEvents)
          .set({ actorName: 'forged' })
          .where(eq(auditEvents.accountId, a.accountId)),
      ),
    ).rejects.toThrow();
    await expect(
      runInTenantContext(client, { accountId: a.accountId }, (tx) =>
        tx.delete(auditEvents).where(eq(auditEvents.accountId, a.accountId)),
      ),
    ).rejects.toThrow();
    expect(await countEvents(a.accountId)).toBe(1);

    const seenByB = await runInTenantContext(client, { accountId: b.accountId }, (tx) =>
      tx.select({ n: count() }).from(auditEvents).where(eq(auditEvents.accountId, a.accountId)),
    );
    expect(seenByB[0]?.n).toBe(0);
    await expect(
      runInTenantContext(client, { accountId: b.accountId }, (tx) =>
        tx.insert(auditEvents).values({
          accountId: a.accountId,
          actorType: 'system',
          actorName: 'forged',
          action: 'store.created',
          category: 'store',
          source: 'system',
        }),
      ),
    ).rejects.toThrow();
    expect(await findUnprotectedTables(client)).toEqual([]);
  });

  it('filters by store, person, type, period and text, pages with a cursor, and hides account-wide events from members', async () => {
    const { owner, accountId, storeId } = await createAccountWithStore();
    const otherStore = randomUUID();
    const person = { ...ACTOR, userId: owner, name: 'Lina 100%' };
    await recordAuditEvent(client, person, {
      accountId,
      storeIds: [storeId],
      action: 'store.detailsUpdated',
      details: { storeName: 'Urban' },
    });
    await recordAuditEvent(client, ACTOR, {
      accountId,
      storeIds: [otherStore],
      action: 'team.invited',
      details: { email: 'sami@example.com' },
    });
    await recordAuditEvent(client, ACTOR, { accountId, action: 'role.created' });

    const read = (filters: Partial<Parameters<typeof listAuditEvents>[3]>) =>
      listAuditEvents(client, owner, accountId, { visibleStoreIds: null, limit: 10, ...filters });
    const actions = async (filters: Partial<Parameters<typeof listAuditEvents>[3]>) =>
      (await read(filters)).events.map((event) => event.action);

    expect(await actions({ storeId })).toEqual(['store.detailsUpdated']);
    expect(await actions({ actorUserId: owner })).toEqual(['store.detailsUpdated']);
    expect(await actions({ category: 'team' })).toEqual(['team.invited']);
    expect(await actions({ search: 'SAMI' })).toEqual(['team.invited']);
    expect(await actions({ search: '100%' })).toEqual(['store.detailsUpdated']);
    expect(await actions({ search: '%' })).toEqual(['store.detailsUpdated']);
    expect(await actions({ since: new Date(Date.now() + 60_000) })).toEqual([]);
    expect(await actions({ visibleStoreIds: [storeId] })).toEqual(['store.detailsUpdated']);
    expect(await actions({ visibleStoreIds: [] })).toEqual([]);

    const first = await read({ limit: 2 });
    expect(first.events.map((event) => event.action)).toEqual(['role.created', 'team.invited']);
    expect(first.nextCursor).not.toBeNull();
    const second = await read({ limit: 2, after: first.nextCursor });
    expect(second.events.map((event) => event.action)).toEqual(['store.detailsUpdated']);
    expect(second.nextCursor).toBeNull();
    expect((await read({ after: 'garbage' })).events).toHaveLength(3);
  });
});

describe('security events', () => {
  it('records on every account of the person, and nothing for someone in none', async () => {
    const [person] = await client.db
      .insert(users)
      .values({ name: 'Omar', email: newEmail(), emailVerified: true })
      .returning();
    const userId = person?.id ?? '';
    expect(
      await recordUserSecurityEvent(client, { userId, action: 'security.passkeyAdded', ip: null }),
    ).toBe(0);
    const first = await createAccountWithStore(userId);
    const second = {
      accountId: await createAccountForOwner(client, { ownerUserId: userId, name: 'Second' }),
    };
    expect(
      await recordUserSecurityEvent(client, {
        userId,
        action: 'security.passwordReset',
        ip: '198.51.100.4',
      }),
    ).toBe(2);
    for (const { accountId } of [first, second]) {
      const [event] = (
        await listAuditEvents(client, userId, accountId, { visibleStoreIds: null, limit: 1 })
      ).events;
      expect(event).toMatchObject({
        action: 'security.passwordReset',
        actorName: 'Omar',
        ipMasked: '198.51.x.x',
        storeIds: [],
      });
    }
  });

  it('reports a wrong password for an existing account only', async () => {
    const email = newEmail();
    await createVerifiedUser(email);
    const [user] = await client.db.select().from(users).where(eq(users.email, email));
    const reportedBefore = securityEvents.length;
    const wrong = await callAuth('/sign-in/email', { email, password: 'wrong pass 1' });
    expect(wrong.status).toBe(401);
    await waitForSecurityEvent(user?.id ?? '', 'signInFailed');
    const unknown = await callAuth('/sign-in/email', {
      email: newEmail(),
      password: 'wrong pass 1',
    });
    expect(unknown.status).toBe(401);
    await new Promise((resolve) => setTimeout(resolve, 100));
    expect(securityEvents.slice(reportedBefore).map((event) => event.kind)).toEqual([
      'signInFailed',
    ]);
  });
});
