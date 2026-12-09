// Team: invitations, acceptance, the member list, changes, removal and ownership transfer,
// against the real test database (docs/tasks/P1-06-team-invites.md).
import { randomUUID } from 'node:crypto';
import { compareCatalogs } from '@zkzok/i18n';
import { runInTenantContext } from '@zkzok/db';
import { assertTenantIsolation, findUnprotectedTables } from '@zkzok/db/testing';
import { count, eq } from 'drizzle-orm';
import { afterAll, describe, expect, it } from 'vitest';
import { authSessions, listUserProfiles, users } from '../src/modules/identity/index.ts';
import type { Mailer, OutgoingEmail } from '../src/modules/mail/index.ts';
import {
  AccessError,
  createRole,
  deleteRole,
  listAccountRoles,
  resolveAccountAccess,
  resolveStoreAccess,
} from '../src/modules/permissions/index.ts';
import { createStore } from '../src/modules/stores/index.ts';
import {
  TEAM_EMAIL_CATALOGS,
  TeamError,
  acceptInvitation,
  describeInvitation,
  inviteTeamMember,
  isTwoFactorSetupRequired,
  listPendingInvitations,
  listTeamMembers,
  readInvitedEmail,
  removeTeamMember,
  renderTeamEmail,
  resendInvitation,
  revokeInvitation,
  teamInvitations,
  transferAccountOwnership,
  updateTeamMember,
  type InviteInput,
} from '../src/modules/team/index.ts';
import type { SignedInUser } from '../src/modules/identity/index.ts';
import {
  callAuth,
  client,
  closeIdentityHarness,
  newEmail,
  readCookies,
  auth,
} from './identity-harness.ts';

afterAll(async () => {
  await closeIdentityHarness();
});

const outbox: OutgoingEmail[] = [];
const mailer: Mailer = {
  sendMail: async (email) => {
    outbox.push(email);
    await Promise.resolve();
  },
  close: () => undefined,
};
const mail = { mailer, appUrl: 'http://localhost:4320' };

// A person in the identity tables (no sign-in needed for these services).
async function createPerson(twoFactorEnabled = false): Promise<SignedInUser> {
  const email = newEmail();
  const [row] = await client.db
    .insert(users)
    .values({ name: `Person ${email.slice(5, 9)}`, email, emailVerified: true, twoFactorEnabled })
    .returning();
  if (!row) throw new Error('user not created');
  return { userId: row.id, name: row.name, email, locale: 'en' };
}

// An owner with two stores.
async function createTeamAccount(): Promise<{
  owner: SignedInUser;
  accountId: string;
  storeIds: [string, string];
}> {
  const owner = await createPerson(true);
  const first = await createStore(client, owner.userId, {
    name: 'Urban Threads',
    subdomain: `team-${randomUUID().slice(0, 8)}`,
    industry: 'fashion',
    country: 'JO',
    sellingStage: 'starting',
  });
  const second = await createStore(client, owner.userId, {
    name: 'Kids Corner',
    subdomain: `team-${randomUUID().slice(0, 8)}`,
    industry: 'fashion',
    country: 'JO',
    sellingStage: 'starting',
  });
  return { owner, accountId: first.accountId, storeIds: [first.id, second.id] };
}

// The id of a template role in an account.
async function findTemplateRole(owner: string, accountId: string, template: string) {
  const { roles } = await listAccountRoles(client, owner, accountId);
  const role = roles.find((candidate) => candidate.template === template);
  if (!role) throw new Error(`no ${template} role`);
  return role;
}

// Reads the token out of the newest invitation email to an address.
function readInviteToken(to: string): string {
  const email = outbox.filter((sent) => sent.to === to).at(-1);
  const token = email ? /\/invite\/([\w-]+)/.exec(email.text)?.[1] : undefined;
  if (!token) throw new Error(`no invitation email to ${to}`);
  return token;
}

// Invites `email` to the first store as accountant (unless told otherwise).
async function invite(
  inviter: SignedInUser,
  accountId: string,
  email: string,
  overrides: Partial<InviteInput> & { stores: InviteInput['stores'] },
) {
  return inviteTeamMember(client, mail, inviter, accountId, {
    email,
    name: null,
    twoFactorRequired: false,
    expiresInDays: 7,
    ...overrides,
  });
}

// The error a team or permissions call throws.
async function catchServiceError(work: Promise<unknown>): Promise<TeamError | AccessError> {
  try {
    await work;
  } catch (error) {
    if (error instanceof TeamError || error instanceof AccessError) return error;
    throw error;
  }
  throw new Error('expected a service error');
}

describe('team email (screen 171)', () => {
  it('has the same keys and arguments in Arabic and English', () => {
    expect(compareCatalogs(TEAM_EMAIL_CATALOGS.en, TEAM_EMAIL_CATALOGS.ar)).toEqual([]);
  });

  it('lists each store with its role, what is left out, and the link, right-to-left in Arabic', () => {
    const email = renderTeamEmail(
      {
        accountName: 'Odeh Retail',
        inviterName: 'Ahmad <b>',
        inviterEmail: 'ahmad@example.com',
        stores: [
          { storeName: 'Urban Threads', roleName: 'Fulfillment', roleTemplate: 'fulfillment' },
          { storeName: 'Kids', roleName: 'Night shift', roleTemplate: null },
        ],
        excludedAreas: ['payouts', 'settings'],
        twoFactorRequired: true,
        url: 'http://localhost:4320/invite/abc',
        expiresInDays: 7,
      },
      'ar',
    );
    expect(email.subject).toMatch(/Odeh Retail/u);
    expect(email.text).toContain('Urban Threads: تجهيز الطلبات');
    expect(email.text).toContain('Kids: Night shift');
    expect(email.text).toMatch(/المدفوعات والفوترة، الإعدادات/u);
    expect(email.text).toContain('http://localhost:4320/invite/abc');
    expect(email.text).toMatch(/7 أيام/u);
    expect(email.html).toContain('dir="rtl"');
    expect(email.html).toContain('Ahmad &lt;b&gt;');
    expect(email.html).not.toContain('<b>');
  });
});

describe('invitations (screens 10 and 55)', () => {
  it('invites with a role per store, emails the link, lists it, and replaces it on re-invite', async () => {
    const { owner, accountId, storeIds } = await createTeamAccount();
    const accountant = await findTemplateRole(owner.userId, accountId, 'accountant');
    const email = newEmail();
    const first = await invite(owner, accountId, email.toUpperCase(), {
      stores: [{ storeId: storeIds[0], roleId: accountant.id }],
    });
    expect(first.email).toBe(email);
    const sent = outbox.filter((candidate) => candidate.to === email).at(-1);
    expect(sent?.subject).toContain(owner.name);
    expect(sent?.text).toContain('Urban Threads');
    expect(sent?.text).toContain('Accountant');
    const firstToken = readInviteToken(email);
    expect(await readInvitedEmail(client, firstToken)).toBe(email);

    const second = await invite(owner, accountId, email, {
      stores: [{ storeId: storeIds[1], roleId: accountant.id }],
      expiresInDays: 3,
    });
    const pending = await listPendingInvitations(client, owner.userId, accountId);
    expect(pending.map((invitation) => invitation.id)).toEqual([second.id]);
    expect(pending[0]?.stores).toEqual([{ storeId: storeIds[1], roleId: accountant.id }]);
    expect(await readInvitedEmail(client, firstToken)).toBeNull();

    const preview = await describeInvitation(client, readInviteToken(email));
    expect(preview).toMatchObject({
      inviterName: owner.name,
      email,
      hasAccount: false,
      stores: [{ storeName: 'Kids Corner', roleTemplate: 'accountant' }],
    });

    const resent = await resendInvitation(client, mail, owner, second.id);
    expect(Math.round((resent.expiresAt.getTime() - resent.createdAt.getTime()) / 86_400_000)).toBe(
      3,
    );
    const resentToken = readInviteToken(email);
    expect(await readInvitedEmail(client, resentToken)).toBe(email);
    await revokeInvitation(client, owner.userId, second.id);
    expect(await readInvitedEmail(client, resentToken)).toBeNull();
    expect((await catchServiceError(describeInvitation(client, resentToken))).code).toBe(
      'INVITATION_INVALID',
    );
    expect(await listPendingInvitations(client, owner.userId, accountId)).toEqual([]);
  });

  it('refuses invites without the right, beyond one’s own access, to members, or malformed', async () => {
    const { owner, accountId, storeIds } = await createTeamAccount();
    const admin = await findTemplateRole(owner.userId, accountId, 'admin');
    const support = await findTemplateRole(owner.userId, accountId, 'support');
    const teamLead = await createRole(client, owner.userId, accountId, {
      name: 'Team lead',
      permissions: {
        settings: { level: 'edit', export: false },
        orders: { level: 'view', export: false },
      },
      limits: { hideCustomerContact: false, refundApprovalThresholdUsd: null },
    });
    const lead = await createPerson();
    await invite(owner, accountId, lead.email, {
      stores: [{ storeId: storeIds[0], roleId: teamLead.id }],
    });
    await acceptInvitation(client, lead, readInviteToken(lead.email));

    const target = newEmail();
    expect(
      (
        await catchServiceError(
          invite(lead, accountId, target, { stores: [{ storeId: storeIds[0], roleId: admin.id }] }),
        )
      ).code,
    ).toBe('GRANT_EXCEEDS_OWN');
    expect(
      (
        await catchServiceError(
          invite(lead, accountId, target, {
            stores: [{ storeId: storeIds[1], roleId: support.id }],
          }),
        )
      ).code,
    ).toBe('NOT_FOUND');
    expect(
      (
        await catchServiceError(
          invite(owner, accountId, lead.email, {
            stores: [{ storeId: storeIds[0], roleId: support.id }],
          }),
        )
      ).code,
    ).toBe('ALREADY_MEMBER');
    expect(
      (
        await catchServiceError(
          invite(owner, accountId, target, {
            stores: [{ storeId: storeIds[0], roleId: support.id }],
            expiresInDays: 5,
          }),
        )
      ).code,
    ).toBe('VALIDATION');
    expect((await catchServiceError(invite(owner, accountId, target, { stores: [] }))).code).toBe(
      'VALIDATION',
    );

    const support1 = await createPerson();
    await invite(owner, accountId, support1.email, {
      stores: [{ storeId: storeIds[0], roleId: support.id }],
    });
    await acceptInvitation(client, support1, readInviteToken(support1.email));
    expect(
      (
        await catchServiceError(
          invite(support1, accountId, target, {
            stores: [{ storeId: storeIds[0], roleId: support.id }],
          }),
        )
      ).code,
    ).toBe('FORBIDDEN');
  });

  it('joins the invited stores only, once, at the invited address', async () => {
    const { owner, accountId, storeIds } = await createTeamAccount();
    const accountant = await findTemplateRole(owner.userId, accountId, 'accountant');
    const person = await createPerson();
    await invite(owner, accountId, person.email, {
      stores: [{ storeId: storeIds[0], roleId: accountant.id }],
    });
    const token = readInviteToken(person.email);
    expect((await describeInvitation(client, token)).hasAccount).toBe(true);

    const stranger = await createPerson();
    expect((await catchServiceError(acceptInvitation(client, stranger, token))).code).toBe(
      'EMAIL_MISMATCH',
    );
    const accepted = await acceptInvitation(client, person, token);
    expect(accepted).toEqual({
      accountId,
      storeIds: [storeIds[0]],
      twoFactorSetupRequired: false,
    });
    expect((await resolveStoreAccess(client, person.userId, storeIds[0]))?.permissions).toEqual(
      accountant.permissions,
    );
    expect(await resolveStoreAccess(client, person.userId, storeIds[1])).toBeNull();
    expect((await catchServiceError(acceptInvitation(client, person, token))).code).toBe(
      'INVITATION_INVALID',
    );
  });

  it('refuses an expired invitation, and one whose inviter lost the right to offer it', async () => {
    const { owner, accountId, storeIds } = await createTeamAccount();
    const manager = await findTemplateRole(owner.userId, accountId, 'admin');
    const support = await findTemplateRole(owner.userId, accountId, 'support');
    const person = await createPerson();
    await invite(owner, accountId, person.email, {
      stores: [{ storeId: storeIds[0], roleId: support.id }],
    });
    const expiredToken = readInviteToken(person.email);
    await runInTenantContext(client, { accountId }, (tx) =>
      tx
        .update(teamInvitations)
        .set({ expiresAt: new Date(Date.now() - 1000) })
        .where(eq(teamInvitations.email, person.email)),
    );
    expect((await catchServiceError(acceptInvitation(client, person, expiredToken))).code).toBe(
      'INVITATION_INVALID',
    );

    const lead = await createPerson();
    await invite(owner, accountId, lead.email, {
      stores: [{ storeId: storeIds[0], roleId: manager.id }],
    });
    await acceptInvitation(client, lead, readInviteToken(lead.email));
    await invite(lead, accountId, person.email, {
      stores: [{ storeId: storeIds[0], roleId: support.id }],
    });
    const token = readInviteToken(person.email);
    await updateTeamMember(client, owner.userId, accountId, lead.userId, [
      { storeId: storeIds[0], roleId: support.id },
    ]);
    expect((await catchServiceError(acceptInvitation(client, person, token))).code).toBe(
      'INVITATION_INVALID',
    );
  });

  it('holds a member back until two-factor is on, when the invitation asks for it', async () => {
    const { owner, accountId, storeIds } = await createTeamAccount();
    const support = await findTemplateRole(owner.userId, accountId, 'support');
    const person = await createPerson();
    await invite(owner, accountId, person.email, {
      stores: [{ storeId: storeIds[0], roleId: support.id }],
      twoFactorRequired: true,
    });
    const accepted = await acceptInvitation(client, person, readInviteToken(person.email));
    expect(accepted.twoFactorSetupRequired).toBe(true);
    expect(await isTwoFactorSetupRequired(client, person.userId, accountId)).toBe(true);
    expect(await isTwoFactorSetupRequired(client, owner.userId, accountId)).toBe(false);
    expect(await resolveStoreAccess(client, person.userId, storeIds[0])).toBeNull();
    expect(await resolveAccountAccess(client, person.userId, accountId)).toBeNull();
    await client.db
      .update(users)
      .set({ twoFactorEnabled: true })
      .where(eq(users.id, person.userId));
    expect(await resolveStoreAccess(client, person.userId, storeIds[0])).not.toBeNull();
    expect(await isTwoFactorSetupRequired(client, person.userId, accountId)).toBe(false);
  });

  it('keeps a role offered by a pending invitation from being deleted', async () => {
    const { owner, accountId, storeIds } = await createTeamAccount();
    const custom = await createRole(client, owner.userId, accountId, {
      name: 'Night shift',
      permissions: { orders: { level: 'view', export: false } },
      limits: { hideCustomerContact: false, refundApprovalThresholdUsd: null },
    });
    await invite(owner, accountId, newEmail(), {
      stores: [{ storeId: storeIds[0], roleId: custom.id }],
    });
    expect((await catchServiceError(deleteRole(client, owner.userId, custom.id))).code).toBe(
      'ROLE_IN_USE',
    );
  });
});

describe('the team (screen 09) and ownership (09b)', () => {
  it('lists owners first with profiles, changes a member’s roles and removes them', async () => {
    const { owner, accountId, storeIds } = await createTeamAccount();
    const support = await findTemplateRole(owner.userId, accountId, 'support');
    const accountant = await findTemplateRole(owner.userId, accountId, 'accountant');
    const person = await createPerson();
    await invite(owner, accountId, person.email, {
      stores: [{ storeId: storeIds[0], roleId: support.id }],
    });
    await acceptInvitation(client, person, readInviteToken(person.email));

    const team = await listTeamMembers(client, owner.userId, accountId);
    expect(team.map((member) => [member.email, member.isOwner])).toEqual([
      [owner.email, true],
      [person.email, false],
    ]);
    expect(team[0]).toMatchObject({ twoFactorEnabled: true, lastActiveAt: null, stores: [] });
    expect(team[1]?.stores).toEqual([
      expect.objectContaining({ storeName: 'Urban Threads', roleTemplate: 'support' }),
    ]);

    await updateTeamMember(client, owner.userId, accountId, person.userId, [
      { storeId: storeIds[1], roleId: accountant.id },
    ]);
    const changed = (await listTeamMembers(client, owner.userId, accountId))[1];
    expect(changed?.stores.map((store) => [store.storeName, store.roleTemplate])).toEqual([
      ['Kids Corner', 'accountant'],
    ]);
    expect(
      (await catchServiceError(updateTeamMember(client, owner.userId, accountId, owner.userId, [])))
        .code,
    ).toBe('SELF');
    expect(
      (await catchServiceError(removeTeamMember(client, person.userId, accountId, owner.userId)))
        .code,
    ).toBe('FORBIDDEN');

    await removeTeamMember(client, owner.userId, accountId, person.userId);
    expect(await resolveStoreAccess(client, person.userId, storeIds[1])).toBeNull();
    expect((await listTeamMembers(client, owner.userId, accountId)).map((m) => m.email)).toEqual([
      owner.email,
    ]);
  });

  it('transfers ownership to a member with two-factor, after typing the account name', async () => {
    const { owner, accountId, storeIds } = await createTeamAccount();
    const support = await findTemplateRole(owner.userId, accountId, 'support');
    const withoutTwoFactor = await createPerson();
    const next = await createPerson(true);
    for (const person of [withoutTwoFactor, next]) {
      await invite(owner, accountId, person.email, {
        stores: [{ storeId: storeIds[0], roleId: support.id }],
      });
      await acceptInvitation(client, person, readInviteToken(person.email));
    }
    const transfer = (by: string, to: string, confirmation = 'Urban Threads') =>
      transferAccountOwnership(client, by, accountId, { newOwnerUserId: to, confirmation });

    expect((await catchServiceError(transfer(next.userId, next.userId))).code).toBe('FORBIDDEN');
    expect((await catchServiceError(transfer(owner.userId, withoutTwoFactor.userId))).code).toBe(
      'TWO_FACTOR_REQUIRED',
    );
    expect(
      (await catchServiceError(transfer(owner.userId, next.userId, 'urban threads'))).code,
    ).toBe('CONFIRMATION_MISMATCH');
    await transfer(owner.userId, next.userId);

    expect((await resolveAccountAccess(client, next.userId, accountId))?.isOwner).toBe(true);
    const previous = await resolveStoreAccess(client, owner.userId, storeIds[1]);
    expect(previous?.isOwner).toBe(false);
    expect(previous?.permissions.settings.level).toBe('edit');
    expect((await catchServiceError(transfer(owner.userId, next.userId))).code).toBe('FORBIDDEN');
  });
});

describe('refusals and edges of the team services', () => {
  it('refuses what an asker may not do, and keeps owners and themselves out of reach', async () => {
    const { owner, accountId, storeIds } = await createTeamAccount();
    const support = await findTemplateRole(owner.userId, accountId, 'support');
    const member = await createPerson();
    await invite(owner, accountId, member.email, {
      stores: [{ storeId: storeIds[0], roleId: support.id }],
    });
    await acceptInvitation(client, member, readInviteToken(member.email));
    const pending = await invite(owner, accountId, newEmail(), {
      stores: [{ storeId: storeIds[1], roleId: support.id }],
    });

    const codes = async (works: Promise<unknown>[]) =>
      Promise.all(works.map(async (work) => (await catchServiceError(work)).code));
    expect(
      await codes([
        listTeamMembers(client, owner.userId, 'not-a-uuid'),
        listPendingInvitations(client, member.userId, accountId),
        revokeInvitation(client, member.userId, pending.id),
        revokeInvitation(client, owner.userId, 'not-a-uuid'),
        resendInvitation(client, mail, owner, randomUUID()),
        updateTeamMember(client, owner.userId, accountId, randomUUID(), []),
        removeTeamMember(client, owner.userId, accountId, owner.userId),
        acceptInvitation(client, owner, readInviteToken(pending.email)),
        transferAccountOwnership(client, owner.userId, randomUUID(), {
          newOwnerUserId: member.userId,
          confirmation: 'x',
        }),
        transferAccountOwnership(client, owner.userId, accountId, {
          newOwnerUserId: 'nobody',
          confirmation: 'x',
        }),
        describeInvitation(client, ''),
      ]),
    ).toEqual([
      'NOT_FOUND',
      'FORBIDDEN',
      'FORBIDDEN',
      'NOT_FOUND',
      'NOT_FOUND',
      'NOT_FOUND',
      'SELF',
      'EMAIL_MISMATCH',
      'NOT_FOUND',
      'VALIDATION',
      'INVITATION_INVALID',
    ]);
    const second = await createPerson();
    await runInTenantContext(client, { accountId }, (tx) =>
      tx
        .update(teamInvitations)
        .set({ email: owner.email })
        .where(eq(teamInvitations.id, pending.id)),
    );
    expect(
      (await catchServiceError(acceptInvitation(client, owner, readInviteToken(pending.email))))
        .code,
    ).toBe('ALREADY_MEMBER');
    expect(second.userId).not.toBe(owner.userId);
  });

  it('shows a store manager only the members of their stores, and reads last activity', async () => {
    const { owner, accountId, storeIds } = await createTeamAccount();
    const admin = await findTemplateRole(owner.userId, accountId, 'admin');
    const support = await findTemplateRole(owner.userId, accountId, 'support');
    const manager = await createPerson();
    const elsewhere = await createPerson();
    await invite(owner, accountId, manager.email, {
      stores: [{ storeId: storeIds[0], roleId: admin.id }],
    });
    await acceptInvitation(client, manager, readInviteToken(manager.email));
    await invite(owner, accountId, elsewhere.email, {
      stores: [{ storeId: storeIds[1], roleId: support.id }],
    });
    await acceptInvitation(client, elsewhere, readInviteToken(elsewhere.email));
    const seen = await listTeamMembers(client, manager.userId, accountId);
    expect(seen.map((member) => member.email)).toEqual([owner.email, manager.email]);
    expect(
      (
        await catchServiceError(
          removeTeamMember(client, manager.userId, accountId, elsewhere.userId),
        )
      ).code,
    ).toBe('FORBIDDEN');

    expect(await listUserProfiles(client.db, [])).toEqual([]);
    await client.db.insert(authSessions).values({
      userId: manager.userId,
      token: randomUUID(),
      expiresAt: new Date(Date.now() + 86_400_000),
    });
    const [profile] = await listUserProfiles(client.db, [manager.userId]);
    expect(profile?.lastActiveAt).toBeInstanceOf(Date);
  });
});

describe('joining from the link (POST /invitation/sign-up)', () => {
  it('creates the invited address verified and signs in, once; refuses unusable links', async () => {
    const { owner, accountId, storeIds } = await createTeamAccount();
    const support = await findTemplateRole(owner.userId, accountId, 'support');
    const email = newEmail();
    await invite(owner, accountId, email, {
      stores: [{ storeId: storeIds[0], roleId: support.id }],
    });
    const token = readInviteToken(email);

    const weak = await callAuth('/invitation/sign-up', { token, name: 'Lina', password: 'short' });
    expect(weak.status).toBe(400);
    const joined = await callAuth('/invitation/sign-up', {
      token,
      name: 'Lina Khalil',
      password: 'correct-horse-7',
    });
    expect(joined.status).toBe(200);
    const session = await auth.readSession(new Headers({ cookie: readCookies(joined) }));
    expect(session).toMatchObject({ email, name: 'Lina Khalil' });
    const [stored] = await client.db.select().from(users).where(eq(users.email, email));
    expect(stored?.emailVerified).toBe(true);

    const again = await callAuth('/invitation/sign-up', {
      token,
      name: 'Lina',
      password: 'correct-horse-7',
    });
    expect(again.status).toBe(409);
    const unknown = await callAuth('/invitation/sign-up', {
      token: 'not-a-real-token',
      name: 'Lina',
      password: 'correct-horse-7',
    });
    expect(unknown.status).toBe(400);
    expect(((await unknown.json()) as { code?: string }).code).toBe('INVITATION_INVALID');

    if (!session) throw new Error('no session');
    await acceptInvitation(client, session, token);
    expect(await resolveStoreAccess(client, session.userId, storeIds[0])).not.toBeNull();
  });
});

describe('isolation of the team tables', () => {
  it('keeps invitations inside their account, readable elsewhere only with the token', async () => {
    const a = await createTeamAccount();
    const b = await createTeamAccount();
    const support = await findTemplateRole(a.owner.userId, a.accountId, 'support');
    await assertTenantIsolation(
      client,
      { a: { accountId: a.accountId }, b: { accountId: b.accountId } },
      {
        insertRow: async (tx, tenant) => {
          await tx.insert(teamInvitations).values({
            accountId: tenant.accountId ?? '',
            email: newEmail(),
            invitedByUserId: a.owner.userId,
            tokenHash: randomUUID().replaceAll('-', '').repeat(2),
            locale: 'en',
            expiresAt: new Date(Date.now() + 86_400_000),
          });
        },
        countRows: async (tx) =>
          (
            await tx
              .select({ n: count() })
              .from(teamInvitations)
              .where(eq(teamInvitations.accountId, a.accountId))
          )[0]?.n ?? 0,
        updateRows: async (tx) =>
          (
            await tx
              .update(teamInvitations)
              .set({ name: 'hijacked' })
              .where(eq(teamInvitations.accountId, a.accountId))
              .returning()
          ).length,
        deleteRows: async (tx) =>
          (
            await tx
              .delete(teamInvitations)
              .where(eq(teamInvitations.accountId, a.accountId))
              .returning()
          ).length,
      },
    );
    const email = newEmail();
    await invite(a.owner, a.accountId, email, {
      stores: [{ storeId: a.storeIds[0], roleId: support.id }],
    });
    const wrongSecret = await runInTenantContext(client, { secretHash: 'f'.repeat(64) }, (tx) =>
      tx.select({ n: count() }).from(teamInvitations),
    );
    expect(wrongSecret[0]?.n).toBe(0);
    expect(await readInvitedEmail(client, readInviteToken(email))).toBe(email);
    expect(await findUnprotectedTables(client)).toEqual([]);
  });
});
