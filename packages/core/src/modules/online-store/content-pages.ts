/**
 * A store's content pages in the admin (P3-06b, screen 94): listing, reading, saving with a
 * link built from the title, showing, hiding and deleting. Reading needs `settings: view`,
 * writing `settings: edit` (the online store's own area comes with P3-10), and nothing is
 * written in an archived store.
 * @module online-store
 */
import { DEFAULT_LOCALE } from '@zkzok/i18n/locales';
import { runInTenantContext, type DatabaseClient, type TenantTransaction } from '@zkzok/db';
import { and, count, desc, eq, inArray, sql } from 'drizzle-orm';
import { isUniqueViolation } from '../../errors.ts';
import { createProductHandle, findFreeHandle, sanitizeRichText } from '../catalog/index.ts';
import { resolveStoreAreaScope, type RequiredAccess } from '../permissions/index.ts';
import {
  checkContentPageLanguages,
  ContentPageError,
  PAGE_LIMITS,
  parseContentPageIds,
  parseContentPageInput,
  type ContentPageInput,
  type ParsedContentPage,
} from './page-rules.ts';
import { storePages, type LocalizedTexts } from './schema.ts';

/** A content page as the editor reads it. */
export interface ContentPage {
  readonly id: string;
  readonly handle: string;
  readonly template: string;
  readonly title: LocalizedTexts;
  readonly bodyHtml: LocalizedTexts;
  readonly seoTitle: LocalizedTexts;
  readonly seoDescription: LocalizedTexts;
  readonly published: boolean;
  readonly publishAt: Date | null;
  readonly createdAt: Date;
  readonly updatedAt: Date;
}

/** The columns the editor reads. */
const PAGE_COLUMNS = {
  id: storePages.id,
  handle: storePages.handle,
  template: storePages.template,
  title: storePages.title,
  bodyHtml: storePages.bodyHtml,
  seoTitle: storePages.seoTitle,
  seoDescription: storePages.seoDescription,
  published: storePages.published,
  publishAt: storePages.publishAt,
  createdAt: storePages.createdAt,
  updatedAt: storePages.updatedAt,
};

/**
 * Checks the person's access to the store's pages.
 *
 * @param client - The database client.
 * @param userId - The person.
 * @param storeId - The store.
 * @param required - View to read, edit to write.
 * @returns The store's tenant context, its languages and its own language.
 * @throws ContentPageError `NOT_FOUND`, `FORBIDDEN`, `ARCHIVED`.
 */
async function requirePageAccess(
  client: DatabaseClient,
  userId: string,
  storeId: string,
  required: RequiredAccess,
) {
  const scope = await resolveStoreAreaScope(client, userId, storeId, 'settings', required);
  if (typeof scope === 'string') throw new ContentPageError(scope);
  // A store still in setup may not have chosen its languages yet: the platform's then.
  const defaultLanguage = scope.store.defaultLanguage ?? DEFAULT_LOCALE;
  const languages = scope.store.languages.length > 0 ? scope.store.languages : [defaultLanguage];
  return { context: scope.context, store: { languages, defaultLanguage } };
}

/**
 * Reads one of the store's pages.
 *
 * @param tx - The store's transaction.
 * @param pageId - The page.
 * @returns The page.
 * @throws ContentPageError `NOT_FOUND` when the store has no such page.
 */
async function requireContentPage(tx: TenantTransaction, pageId: string): Promise<ContentPage> {
  const [page] = await tx.select(PAGE_COLUMNS).from(storePages).where(eq(storePages.id, pageId));
  if (!page) throw new ContentPageError('NOT_FOUND');
  return page;
}

/**
 * The columns a save writes (the handle is decided separately), with the contents sanitized.
 *
 * @param parsed - The checked input.
 * @param userId - Who saves it.
 * @returns The columns.
 * @see sanitizeRichText - the allowed HTML (ADR-0016).
 */
function readPageColumns(parsed: ParsedContentPage, userId: string) {
  return {
    title: parsed.title,
    bodyHtml: Object.fromEntries(
      Object.entries(parsed.bodyHtml).map(([language, html]) => [language, sanitizeRichText(html)]),
    ),
    seoTitle: parsed.seoTitle,
    seoDescription: parsed.seoDescription,
    published: parsed.published,
    publishAt: parsed.publishAt,
    updatedBy: userId,
  };
}

/**
 * Runs a page write, turning a link taken at the same moment by another save into
 * `HANDLE_TAKEN`.
 *
 * @param work - The write.
 * @returns What it returns.
 * @throws ContentPageError `HANDLE_TAKEN` (`handle`).
 */
async function runPageWrite<T>(work: () => Promise<T>): Promise<T> {
  try {
    return await work();
  } catch (error) {
    if (isUniqueViolation(error, 'store_pages_store_handle_idx')) {
      throw new ContentPageError('HANDLE_TAKEN', 'handle');
    }
    throw error;
  }
}

/**
 * Lists the store's pages, newest change first (screen 94).
 *
 * @param client - The database client.
 * @param userId - Who asks (needs settings: view).
 * @param storeId - The store.
 * @returns The pages.
 * @throws ContentPageError `NOT_FOUND`, `FORBIDDEN`.
 */
export async function listContentPages(
  client: DatabaseClient,
  userId: string,
  storeId: string,
): Promise<ContentPage[]> {
  const scope = await requirePageAccess(client, userId, storeId, 'view');
  return runInTenantContext(client, scope.context, (tx) =>
    tx
      .select(PAGE_COLUMNS)
      .from(storePages)
      .orderBy(desc(storePages.updatedAt), desc(storePages.createdAt)),
  );
}

/**
 * Reads a page for the editor.
 *
 * @param client - The database client.
 * @param userId - Who asks (needs settings: view).
 * @param storeId - The store.
 * @param pageId - The page.
 * @returns The page.
 * @throws ContentPageError `NOT_FOUND`, `FORBIDDEN`.
 */
export async function findContentPage(
  client: DatabaseClient,
  userId: string,
  storeId: string,
  pageId: string,
): Promise<ContentPage> {
  const scope = await requirePageAccess(client, userId, storeId, 'view');
  return runInTenantContext(client, scope.context, (tx) => requireContentPage(tx, pageId));
}

/**
 * Creates a page; a taken link gets a number appended.
 *
 * @param client - The database client.
 * @param userId - Who creates it (needs settings: edit).
 * @param storeId - The store.
 * @param input - Its texts by language, link, visibility and listing.
 * @returns The page.
 * @throws ContentPageError `NOT_FOUND`, `FORBIDDEN`, `ARCHIVED`, `VALIDATION`, `LIMIT_REACHED`.
 * @see updateContentPage - saving it again.
 */
export async function createContentPage(
  client: DatabaseClient,
  userId: string,
  storeId: string,
  input: ContentPageInput,
): Promise<ContentPage> {
  const scope = await requirePageAccess(client, userId, storeId, 'edit');
  const parsed = parseContentPageInput(input);
  checkContentPageLanguages(parsed, scope.store);
  return runPageWrite(() =>
    runInTenantContext(client, scope.context, async (tx) => {
      const [existing] = await tx.select({ total: count() }).from(storePages);
      if ((existing?.total ?? 0) >= PAGE_LIMITS.perStore) {
        throw new ContentPageError('LIMIT_REACHED');
      }
      const title = parsed.title[scope.store.defaultLanguage] ?? '';
      const handle = await findFreeHandle(
        tx,
        storePages,
        storeId,
        parsed.handle ?? createProductHandle(title),
      );
      const [created] = await tx
        .insert(storePages)
        .values({ ...readPageColumns(parsed, userId), handle, storeId })
        .returning({ id: storePages.id });
      if (!created) throw new Error('Content page was not created.');
      return requireContentPage(tx, created.id);
    }),
  );
}

/**
 * Saves a page as sent. The link changes only when one is sent; a taken one is refused, since
 * the merchant chose it.
 *
 * @param client - The database client.
 * @param userId - Who saves it (needs settings: edit).
 * @param storeId - The store.
 * @param pageId - The page.
 * @param input - Its texts by language, link, visibility and listing.
 * @returns The page.
 * @throws ContentPageError `NOT_FOUND`, `FORBIDDEN`, `ARCHIVED`, `VALIDATION`, `HANDLE_TAKEN`.
 * @see createContentPage - the first save.
 */
export async function updateContentPage(
  client: DatabaseClient,
  userId: string,
  storeId: string,
  pageId: string,
  input: ContentPageInput,
): Promise<ContentPage> {
  const scope = await requirePageAccess(client, userId, storeId, 'edit');
  const parsed = parseContentPageInput(input);
  checkContentPageLanguages(parsed, scope.store);
  return runPageWrite(() =>
    runInTenantContext(client, scope.context, async (tx) => {
      const page = await requireContentPage(tx, pageId);
      const handle = parsed.handle ?? page.handle;
      if (
        handle !== page.handle &&
        (await findFreeHandle(tx, storePages, storeId, handle, pageId)) !== handle
      ) {
        throw new ContentPageError('HANDLE_TAKEN', 'handle');
      }
      await tx
        .update(storePages)
        .set({ ...readPageColumns(parsed, userId), handle, updatedAt: new Date() })
        .where(eq(storePages.id, pageId));
      return requireContentPage(tx, pageId);
    }),
  );
}

/**
 * Deletes pages; ids not in the store are ignored.
 *
 * @param client - The database client.
 * @param userId - Who deletes them (needs settings: edit).
 * @param storeId - The store.
 * @param pageIds - The pages (up to 250).
 * @returns How many were deleted, and their titles in the store's language (for the audit log).
 * @throws ContentPageError `NOT_FOUND`, `FORBIDDEN`, `ARCHIVED`, `VALIDATION`.
 */
export async function deleteContentPages(
  client: DatabaseClient,
  userId: string,
  storeId: string,
  pageIds: readonly string[],
): Promise<{ deleted: number; titles: string[] }> {
  const scope = await requirePageAccess(client, userId, storeId, 'edit');
  const ids = parseContentPageIds(pageIds);
  return runInTenantContext(client, scope.context, async (tx) => {
    const deleted = await tx
      .delete(storePages)
      .where(inArray(storePages.id, ids))
      .returning({ title: storePages.title, createdAt: storePages.createdAt });
    const titles = deleted
      .toSorted((first, second) => first.createdAt.getTime() - second.createdAt.getTime())
      .map((row) => row.title[scope.store.defaultLanguage] ?? '');
    return { deleted: deleted.length, titles };
  });
}

/**
 * Shows or hides pages on the online store in one go.
 *
 * @param client - The database client.
 * @param userId - Who changes them (needs settings: edit).
 * @param storeId - The store.
 * @param pageIds - The pages (up to 250); ids not in the store are ignored.
 * @param published - Shown or hidden.
 * @returns How many changed.
 * @throws ContentPageError `NOT_FOUND`, `FORBIDDEN`, `ARCHIVED`, `VALIDATION`.
 */
export async function setContentPagesPublished(
  client: DatabaseClient,
  userId: string,
  storeId: string,
  pageIds: readonly string[],
  published: boolean,
): Promise<number> {
  const scope = await requirePageAccess(client, userId, storeId, 'edit');
  const ids = parseContentPageIds(pageIds);
  return runInTenantContext(client, scope.context, async (tx) => {
    const changed = await tx
      .update(storePages)
      .set({ published, updatedAt: new Date(), updatedBy: userId })
      .where(and(inArray(storePages.id, ids), sql`${storePages.published} <> ${published}`))
      .returning({ id: storePages.id });
    return changed.length;
  });
}

/**
 * Reads a page by its address, in whatever context the transaction is: the public one sees
 * visible pages only (its read policy), the store's own every page (a preview).
 *
 * @param tx - A public store transaction, or the store's own.
 * @param handle - The page's address.
 * @returns The page, or null when the context does not see one with it.
 * @see findOnlineStoreContentPage - its caller.
 */
export async function findContentPageByHandle(
  tx: TenantTransaction,
  handle: string,
): Promise<ContentPage | null> {
  const [page] = await tx
    .select(PAGE_COLUMNS)
    .from(storePages)
    .where(eq(storePages.handle, handle));
  return page ?? null;
}
