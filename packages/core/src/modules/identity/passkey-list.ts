/**
 * The passkey list for screen 84b: only what the person needs to recognise each passkey
 * (name, authenticator, when it was added and last used), never key material.
 * @module identity
 */
import { getAuthenticatorName } from '@better-auth/passkey';
import type { BetterAuthPlugin } from 'better-auth';
import { createAuthEndpoint, sessionMiddleware } from 'better-auth/api';
import { asc, eq } from 'drizzle-orm';
import type { PostgresJsDatabase } from 'drizzle-orm/postgres-js';
import { authPasskeys } from './schema.ts';

/** One passkey as the admin shows it. */
export interface PasskeySummary {
  readonly id: string;
  /** The person's label, if they gave one. */
  readonly name: string | null;
  /** The authenticator model (e.g. "iCloud Keychain"), when known. */
  readonly provider: string | null;
  readonly createdAt: string;
  readonly lastUsedAt: string | null;
}

/**
 * Lists a user's passkeys, oldest first, without public keys or counters.
 *
 * @param database - Drizzle over the app role.
 * @param userId - Whose passkeys.
 * @returns The summaries.
 * @see createPasskeyListPlugin - serves them at `GET /passkey/list`.
 */
export async function listPasskeySummaries(
  database: PostgresJsDatabase,
  userId: string,
): Promise<PasskeySummary[]> {
  const rows = await database
    .select({
      id: authPasskeys.id,
      name: authPasskeys.name,
      aaguid: authPasskeys.aaguid,
      createdAt: authPasskeys.createdAt,
      lastUsedAt: authPasskeys.lastUsedAt,
    })
    .from(authPasskeys)
    .where(eq(authPasskeys.userId, userId))
    .orderBy(asc(authPasskeys.createdAt));
  return rows.map((row) => ({
    id: row.id,
    name: row.name?.trim() ? row.name : null,
    provider: getAuthenticatorName(row.aaguid) ?? null,
    createdAt: row.createdAt.toISOString(),
    lastUsedAt: row.lastUsedAt?.toISOString() ?? null,
  }));
}

/**
 * A Better Auth plugin adding `GET /passkey/list` for the signed-in user (replaces the
 * plugin's own list, which returns key material and lacks "last used").
 *
 * @param database - Drizzle over the app role.
 * @returns The plugin.
 * @see listPasskeySummaries - the query.
 */
export function createPasskeyListPlugin(database: PostgresJsDatabase): BetterAuthPlugin {
  return {
    id: 'zkzok-passkey-list',
    endpoints: {
      listPasskeySummaries: createAuthEndpoint(
        '/passkey/list',
        { method: 'GET', use: [sessionMiddleware] },
        async (context) =>
          context.json(await listPasskeySummaries(database, context.context.session.user.id)),
      ),
    },
  };
}
