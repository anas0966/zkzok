/**
 * A store's redirects (P3-06d, screen 97): listing with their visits, creating, editing,
 * deleting and importing them; finding the one for a path no page answers and counting its
 * visit; and keeping a product's old address working when it changes (no chains, no loops).
 * Reading needs `settings: view`, writing `settings: edit`, and nothing is written in an
 * archived store.
 * @module online-store
 */
import { runInTenantContext, type DatabaseClient, type TenantTransaction } from '@zkzok/db';
import { count, desc, eq, ilike, inArray, or, sql } from 'drizzle-orm';
import { isUniqueViolation } from '../../errors.ts';
import {
  escapeLikePattern,
  registerHandleChangeListener,
  type HandleChange,
} from '../catalog/index.ts';
import type { RequiredAccess } from '../permissions/index.ts';
import { resolveOnlineStoreScope } from './localized-texts.ts';
import {
  parseRedirectIds,
  parseRedirectInput,
  REDIRECT_LIMITS,
  StoreSettingsError,
  type RedirectInput,
  type RedirectSource,
} from './redirect-rules.ts';
import { storePreferences, storeRedirectHits, storeRedirects } from './schema.ts';

/** A redirect as screen 97 lists it. */
export interface Redirect {
  readonly id: string;
  readonly fromPath: string;
  readonly toPath: string;
  readonly source: RedirectSource;
  /** Times followed in the last 30 days. */
  readonly visits: number;
  readonly createdAt: Date;
}

/** What an import did: rows added, rows that replaced a target, and rows refused. */
export interface RedirectImportReport {
  readonly created: number;
  readonly updated: number;
  readonly refused: readonly { readonly line: number; readonly field: string }[];
}

/**
 * Checks the person's access to the store's redirects.
 *
 * @param client - The database client.
 * @param userId - The person.
 * @param storeId - The store.
 * @param required - View to read, edit to write.
 * @returns The store's tenant context.
 * @throws StoreSettingsError `NOT_FOUND`, `FORBIDDEN`, `ARCHIVED`.
 */
export async function requireStoreSettingsAccess(
  client: DatabaseClient,
  userId: string,
  storeId: string,
  required: RequiredAccess,
): Promise<Exclude<Awaited<ReturnType<typeof resolveOnlineStoreScope>>, string>> {
  const scope = await resolveOnlineStoreScope(client, userId, storeId, required);
  if (typeof scope === 'string') throw new StoreSettingsError(scope);
  return scope;
}

/**
 * The visits of the last 30 days, per redirect, as a column. The outer table is named in full:
 * Drizzle writes a single-table select's columns without it.
 */
const VISITS = sql<number>`coalesce((select sum(${storeRedirectHits.hits}) from ${storeRedirectHits} where ${storeRedirectHits.redirectId} = "store_redirects"."id" and ${storeRedirectHits.day} >= current_date - ${REDIRECT_LIMITS.visitDays - 1}::int), 0)::int`;

/** The columns screen 97 reads. */
const REDIRECT_COLUMNS = {
  id: storeRedirects.id,
  fromPath: storeRedirects.fromPath,
  toPath: storeRedirects.toPath,
  source: storeRedirects.source,
  visits: VISITS,
  createdAt: storeRedirects.createdAt,
};

/**
 * Reads one of the store's redirects.
 *
 * @param tx - The store's transaction.
 * @param redirectId - The redirect.
 * @returns The redirect.
 * @throws StoreSettingsError `NOT_FOUND`.
 */
async function requireRedirect(tx: TenantTransaction, redirectId: string): Promise<Redirect> {
  const [row] = await tx
    .select(REDIRECT_COLUMNS)
    .from(storeRedirects)
    .where(eq(storeRedirects.id, redirectId));
  if (!row) throw new StoreSettingsError('NOT_FOUND');
  return { ...row, source: row.source as RedirectSource };
}

/**
 * Runs a redirect write, turning an old path taken at the same moment into `PATH_TAKEN`.
 *
 * @param work - The write.
 * @returns What it returns.
 * @throws StoreSettingsError `PATH_TAKEN` (`from`).
 */
async function runRedirectWrite<T>(work: () => Promise<T>): Promise<T> {
  try {
    return await work();
  } catch (error) {
    if (isUniqueViolation(error, 'store_redirects_store_from_idx')) {
      throw new StoreSettingsError('PATH_TAKEN', 'from');
    }
    throw error;
  }
}

/**
 * Counts the store's redirects, refusing once the limit is reached.
 *
 * @param tx - The store's transaction.
 * @param adding - How many are about to be added.
 * @throws StoreSettingsError `LIMIT_REACHED`.
 */
async function checkRedirectRoom(tx: TenantTransaction, adding: number): Promise<void> {
  const [existing] = await tx.select({ total: count() }).from(storeRedirects);
  if ((existing?.total ?? 0) + adding > REDIRECT_LIMITS.perStore) {
    throw new StoreSettingsError('LIMIT_REACHED');
  }
}

/**
 * Lists the store's redirects, newest first, a page at a time, optionally those whose old or
 * new path contains a text.
 *
 * @param client - The database client.
 * @param userId - Who asks (needs onlineStore: view).
 * @param storeId - The store.
 * @param query - The search, page and page size (50 by default, 100 at most).
 * @param query.search - Text in either path.
 * @param query.page - The page, from 1.
 * @param query.pageSize - Rows per page.
 * @returns The page and the total.
 * @throws StoreSettingsError `NOT_FOUND`, `FORBIDDEN`.
 */
export async function listRedirects(
  client: DatabaseClient,
  userId: string,
  storeId: string,
  query: { readonly search?: string; readonly page?: number; readonly pageSize?: number },
): Promise<{ items: Redirect[]; total: number; page: number; pageSize: number }> {
  const scope = await requireStoreSettingsAccess(client, userId, storeId, 'view');
  const pageSize = Math.min(Math.max(Math.trunc(query.pageSize ?? 50), 1), 100);
  const page = Math.max(Math.trunc(query.page ?? 1), 1);
  const search = (query.search ?? '').trim().slice(0, 200);
  const pattern = `%${escapeLikePattern(search)}%`;
  const filter = search
    ? or(ilike(storeRedirects.fromPath, pattern), ilike(storeRedirects.toPath, pattern))
    : undefined;
  return runInTenantContext(client, scope.context, async (tx) => {
    const [rows, [totals]] = await Promise.all([
      tx
        .select(REDIRECT_COLUMNS)
        .from(storeRedirects)
        .where(filter)
        .orderBy(desc(storeRedirects.createdAt), desc(storeRedirects.id))
        .limit(pageSize)
        .offset((page - 1) * pageSize),
      tx.select({ total: count() }).from(storeRedirects).where(filter),
    ]);
    return {
      items: rows.map((row) => ({ ...row, source: row.source as RedirectSource })),
      total: totals?.total ?? 0,
      page,
      pageSize,
    };
  });
}

/**
 * Creates a redirect by hand.
 *
 * @param client - The database client.
 * @param userId - Who creates it (needs onlineStore: edit).
 * @param storeId - The store.
 * @param input - The old path and the target.
 * @returns The redirect.
 * @throws StoreSettingsError `NOT_FOUND`, `FORBIDDEN`, `ARCHIVED`, `VALIDATION`, `PATH_TAKEN`,
 *   `LIMIT_REACHED`.
 */
export async function createRedirect(
  client: DatabaseClient,
  userId: string,
  storeId: string,
  input: RedirectInput,
): Promise<Redirect> {
  const scope = await requireStoreSettingsAccess(client, userId, storeId, 'edit');
  const parsed = parseRedirectInput(input);
  return runRedirectWrite(() =>
    runInTenantContext(client, scope.context, async (tx) => {
      await checkRedirectRoom(tx, 1);
      const [created] = await tx
        .insert(storeRedirects)
        .values({ storeId, ...parsed, source: 'manual' })
        .returning({ id: storeRedirects.id });
      if (!created) throw new Error('Redirect was not created.');
      return requireRedirect(tx, created.id);
    }),
  );
}

/**
 * Saves a redirect's old path and target.
 *
 * @param client - The database client.
 * @param userId - Who saves it (needs onlineStore: edit).
 * @param storeId - The store.
 * @param redirectId - The redirect.
 * @param input - The old path and the target.
 * @returns The redirect.
 * @throws StoreSettingsError `NOT_FOUND`, `FORBIDDEN`, `ARCHIVED`, `VALIDATION`, `PATH_TAKEN`.
 */
export async function updateRedirect(
  client: DatabaseClient,
  userId: string,
  storeId: string,
  redirectId: string,
  input: RedirectInput,
): Promise<Redirect> {
  const scope = await requireStoreSettingsAccess(client, userId, storeId, 'edit');
  const parsed = parseRedirectInput(input);
  return runRedirectWrite(() =>
    runInTenantContext(client, scope.context, async (tx) => {
      await requireRedirect(tx, redirectId);
      await tx
        .update(storeRedirects)
        .set({ ...parsed, updatedAt: new Date() })
        .where(eq(storeRedirects.id, redirectId));
      return requireRedirect(tx, redirectId);
    }),
  );
}

/**
 * Deletes redirects; ids not in the store are ignored.
 *
 * @param client - The database client.
 * @param userId - Who deletes them (needs onlineStore: edit).
 * @param storeId - The store.
 * @param redirectIds - The redirects (up to 250).
 * @returns How many were deleted.
 * @throws StoreSettingsError `NOT_FOUND`, `FORBIDDEN`, `ARCHIVED`, `VALIDATION`.
 */
export async function deleteRedirects(
  client: DatabaseClient,
  userId: string,
  storeId: string,
  redirectIds: readonly string[],
): Promise<number> {
  const scope = await requireStoreSettingsAccess(client, userId, storeId, 'edit');
  const ids = parseRedirectIds(redirectIds);
  return runInTenantContext(client, scope.context, async (tx) => {
    const deleted = await tx
      .delete(storeRedirects)
      .where(inArray(storeRedirects.id, ids))
      .returning({ id: storeRedirects.id });
    return deleted.length;
  });
}

/**
 * Imports redirects (a CSV's rows, read by the admin): a new old path is added, a known one
 * takes the row's target, and a row that is not a redirect is reported by its line (from 1).
 *
 * @param client - The database client.
 * @param userId - Who imports (needs onlineStore: edit).
 * @param storeId - The store.
 * @param rows - The rows (up to 1,000).
 * @returns What was added, replaced and refused.
 * @throws StoreSettingsError `NOT_FOUND`, `FORBIDDEN`, `ARCHIVED`, `VALIDATION` (`rows`),
 *   `LIMIT_REACHED`.
 */
export async function importRedirects(
  client: DatabaseClient,
  userId: string,
  storeId: string,
  rows: readonly RedirectInput[],
): Promise<RedirectImportReport> {
  const scope = await requireStoreSettingsAccess(client, userId, storeId, 'edit');
  if (rows.length > REDIRECT_LIMITS.importRows) throw new StoreSettingsError('VALIDATION', 'rows');
  const refused: { line: number; field: string }[] = [];
  const valid = new Map<string, string>();
  for (const [index, row] of rows.entries()) {
    try {
      const parsed = parseRedirectInput(row);
      valid.set(parsed.fromPath, parsed.toPath);
    } catch (error) {
      if (!(error instanceof StoreSettingsError)) throw error;
      refused.push({ line: index + 1, field: error.field ?? 'from' });
    }
  }
  return runInTenantContext(client, scope.context, async (tx) => {
    const paths = [...valid.keys()];
    const known = new Set(
      paths.length === 0
        ? []
        : (
            await tx
              .select({ fromPath: storeRedirects.fromPath })
              .from(storeRedirects)
              .where(inArray(storeRedirects.fromPath, paths))
          ).map((row) => row.fromPath),
    );
    await checkRedirectRoom(tx, paths.length - known.size);
    for (const [fromPath, toPath] of valid) {
      await tx
        .insert(storeRedirects)
        .values({ storeId, fromPath, toPath, source: 'import' })
        .onConflictDoUpdate({
          target: [storeRedirects.storeId, storeRedirects.fromPath],
          set: { toPath, source: 'import', updatedAt: new Date() },
        });
    }
    return { created: paths.length - known.size, updated: known.size, refused };
  });
}

/**
 * Finds the redirect for one of some normalized paths, in the order given.
 *
 * @param tx - A public store transaction.
 * @param paths - The candidate paths.
 * @returns The redirect found first and the path it matched, or null.
 */
export async function findRedirectForPaths(
  tx: TenantTransaction,
  paths: readonly string[],
): Promise<{ readonly id: string; readonly fromPath: string; readonly toPath: string } | null> {
  if (paths.length === 0) return null;
  const rows = await tx
    .select({
      id: storeRedirects.id,
      fromPath: storeRedirects.fromPath,
      toPath: storeRedirects.toPath,
    })
    .from(storeRedirects)
    .where(inArray(storeRedirects.fromPath, [...paths]));
  for (const path of paths) {
    const found = rows.find((row) => row.fromPath === path);
    if (found) return found;
  }
  return null;
}

/**
 * Counts a redirect's visit for today.
 *
 * @param client - The database client.
 * @param storeId - The store.
 * @param redirectId - The redirect followed.
 * @returns Resolves once counted.
 */
export async function recordRedirectVisit(
  client: DatabaseClient,
  storeId: string,
  redirectId: string,
): Promise<void> {
  await runInTenantContext(client, { storeId }, (tx) =>
    tx
      .insert(storeRedirectHits)
      .values({ storeId, redirectId, day: sql`current_date`, hits: 1 })
      .onConflictDoUpdate({
        target: [storeRedirectHits.redirectId, storeRedirectHits.day],
        set: { hits: sql`${storeRedirectHits.hits} + 1` },
      }),
  );
}

/**
 * Keeps a product's old address working after it changes, inside the save's transaction:
 * the old address redirects to the new one, redirects to the old one now go straight to the
 * new one, and a redirect from the new address (the product went back to it) is dropped.
 * Nothing happens when the store turned automatic redirects off, or is at its limit.
 *
 * @param tx - The save's transaction (the store's).
 * @param change - The old and new addresses.
 * @returns Resolves once done.
 * @see connectOnlineStoreToCatalog - its registration.
 */
async function addChangedHandleRedirect(
  tx: TenantTransaction,
  change: HandleChange,
): Promise<void> {
  const [preferences] = await tx
    .select({ autoRedirect: storePreferences.autoRedirect })
    .from(storePreferences);
  if (preferences && !preferences.autoRedirect) return;
  const from = `/products/${change.from}`;
  const to = `/products/${change.to}`;
  await tx.delete(storeRedirects).where(eq(storeRedirects.fromPath, to));
  await tx
    .update(storeRedirects)
    .set({ toPath: to, updatedAt: new Date() })
    .where(eq(storeRedirects.toPath, from));
  const [existing] = await tx.select({ total: count() }).from(storeRedirects);
  if ((existing?.total ?? 0) >= REDIRECT_LIMITS.perStore) return;
  await tx
    .insert(storeRedirects)
    .values({ storeId: change.storeId, fromPath: from, toPath: to, source: 'automatic' })
    .onConflictDoUpdate({
      target: [storeRedirects.storeId, storeRedirects.fromPath],
      set: { toPath: to, source: 'automatic', updatedAt: new Date() },
    });
}

/**
 * Connects the online store to the catalog: a product's changed address redirects (P3-06d).
 * Called once at start-up wherever products are saved; calling again changes nothing.
 *
 * @returns Nothing.
 * @see registerHandleChangeListener - the catalog's side.
 */
export function connectOnlineStoreToCatalog(): void {
  registerHandleChangeListener(addChangedHandleRedirect);
}
