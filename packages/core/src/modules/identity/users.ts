/**
 * What other modules may read about people: name, address, whether two-factor is on, and
 * when they were last active (screen 09). Never passwords, sessions or key material.
 * @module identity
 */
import { eq, inArray, max, sql } from 'drizzle-orm';
import type { PostgresJsDatabase } from 'drizzle-orm/postgres-js';
import { authSessions, users } from './schema.ts';

/** A person as the team list shows them. */
export interface UserProfile {
  readonly userId: string;
  readonly name: string;
  readonly email: string;
  readonly twoFactorEnabled: boolean;
  /** The latest activity of any of their sessions, or `null` when never signed in. */
  readonly lastActiveAt: Date | null;
}

/**
 * Reads several people's profiles at once.
 *
 * @param database - Drizzle over the app role.
 * @param userIds - The people.
 * @returns Their profiles, in no particular order; unknown ids are left out.
 * @see findUserIdByEmail - by address.
 */
export async function listUserProfiles(
  database: PostgresJsDatabase,
  userIds: readonly string[],
): Promise<UserProfile[]> {
  if (userIds.length === 0) return [];
  const lastActive = database
    .select({ userId: authSessions.userId, at: max(authSessions.updatedAt).as('at') })
    .from(authSessions)
    .where(inArray(authSessions.userId, [...userIds]))
    .groupBy(authSessions.userId)
    .as('last_active');
  const rows = await database
    .select({
      userId: users.id,
      name: users.name,
      email: users.email,
      twoFactorEnabled: users.twoFactorEnabled,
      lastActiveAt: sql<Date | null>`${lastActive.at}`.mapWith((value: string | Date | null) =>
        value === null ? null : new Date(value),
      ),
    })
    .from(users)
    .leftJoin(lastActive, eq(lastActive.userId, users.id))
    .where(inArray(users.id, [...userIds]));
  return rows;
}

/**
 * Finds who holds an address (case-insensitive, as stored lowercase by sign-up).
 *
 * @param database - Drizzle over the app role.
 * @param email - The address.
 * @returns Their id, or `null` when nobody has an account with it.
 * @see listUserProfiles - their details.
 */
export async function findUserIdByEmail(
  database: PostgresJsDatabase,
  email: string,
): Promise<string | null> {
  const [row] = await database
    .select({ id: users.id })
    .from(users)
    .where(eq(users.email, email.trim().toLowerCase()));
  return row?.id ?? null;
}
