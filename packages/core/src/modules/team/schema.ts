/**
 * Tables of the team module (P1-06): invitations to an account, and the role each one
 * offers in each store. Members themselves live in accounts (`account_members`) and their
 * roles in permissions (`store_role_assignments`).
 * @module team
 */
import { createAccountScopedPolicies, createSecretReadPolicies } from '@zkzok/db';
import { sql } from 'drizzle-orm';
import {
  boolean,
  index,
  pgPolicy,
  pgTable,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core';
import { accounts } from '../accounts/index.ts';
import { roles } from '../permissions/index.ts';
import { stores } from '../stores/index.ts';

/**
 * An invitation to join an account (screen 10). Only the token's SHA-256 is stored; the
 * token itself is in the emailed link. Readable by the account, and by whoever presents
 * the token (before they are a member).
 */
export const teamInvitations = pgTable(
  'team_invitations',
  {
    id: uuid('id')
      .primaryKey()
      .default(sql`uuidv7()`),
    accountId: uuid('account_id')
      .notNull()
      .references(() => accounts.id, { onDelete: 'cascade' }),
    /** Lowercased; the only address that may accept it. */
    email: text('email').notNull(),
    /** Optional, typed by the inviter; the invitee may change it when joining. */
    name: text('name'),
    /** A user of the identity module; no foreign key across modules (ADR-0014). */
    invitedByUserId: uuid('invited_by_user_id').notNull(),
    tokenHash: text('token_hash').notNull(),
    twoFactorRequired: boolean('two_factor_required').notNull().default(false),
    /** Language of the email, the inviter's. */
    locale: text('locale').notNull(),
    expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    acceptedAt: timestamp('accepted_at', { withTimezone: true }),
    revokedAt: timestamp('revoked_at', { withTimezone: true }),
  },
  (table) => [
    uniqueIndex('team_invitations_token_hash_unique').on(table.tokenHash),
    // One pending invitation per address in an account; a new one replaces it.
    uniqueIndex('team_invitations_pending_email_unique')
      .on(table.accountId, table.email)
      .where(sql`${table.acceptedAt} is null and ${table.revokedAt} is null`),
    index('team_invitations_account_id_idx').on(table.accountId),
    ...createAccountScopedPolicies(table.accountId),
    ...createSecretReadPolicies(table.tokenHash),
  ],
).enableRLS();

/** The role an invitation offers in one store. */
export const teamInvitationStores = pgTable(
  'team_invitation_stores',
  {
    id: uuid('id')
      .primaryKey()
      .default(sql`uuidv7()`),
    invitationId: uuid('invitation_id')
      .notNull()
      .references(() => teamInvitations.id, { onDelete: 'cascade' }),
    accountId: uuid('account_id')
      .notNull()
      .references(() => accounts.id, { onDelete: 'cascade' }),
    storeId: uuid('store_id')
      .notNull()
      .references(() => stores.id, { onDelete: 'cascade' }),
    /** A role offered by a pending invitation cannot be deleted (ROLE_IN_USE). */
    roleId: uuid('role_id')
      .notNull()
      .references(() => roles.id, { onDelete: 'restrict' }),
  },
  (table) => [
    uniqueIndex('team_invitation_stores_invitation_store_unique').on(
      table.invitationId,
      table.storeId,
    ),
    index('team_invitation_stores_role_id_idx').on(table.roleId),
    ...createAccountScopedPolicies(table.accountId),
    // Readable with its invitation: the subquery is itself limited by the invitation's policies.
    pgPolicy('tenant_invitation_read', {
      for: 'select',
      using: sql`exists (select 1 from team_invitations where team_invitations.id = ${table.invitationId})`,
    }),
  ],
).enableRLS();
