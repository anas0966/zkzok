/**
 * Services of the media module (P2-03): ask to upload an image, confirm it once stored
 * (its real type and size are checked from the file), delete it, and read a store's ready
 * images for other modules. Uploading and deleting need `products: edit` in the store, as
 * images belong to the catalog editor.
 * @module media
 */
import { runInTenantContext, type DatabaseClient, type TenantTransaction } from '@zkzok/db';
import { and, eq, inArray, sql } from 'drizzle-orm';
import { imageSize } from 'image-size';
import { z } from 'zod';
import { ServiceError, parseServiceInput } from '../../errors.ts';
import {
  resolveStoreAreaScope,
  type RequiredAccess,
  type StoreAreaScope,
} from '../permissions/index.ts';
import { MEDIA_LIMITS, MEDIA_TYPES, detectImageType } from './rules.ts';
import { mediaAssets } from './schema.ts';
import { RemoteFetchError, fetchRemoteFile, type RemoteFetchOptions } from './remote.ts';
import type { MediaStorage, UploadForm } from './storage.ts';

/** Why a media request was refused. */
export type MediaErrorCode = 'VALIDATION' | 'NOT_FOUND' | 'FORBIDDEN' | 'ARCHIVED' | 'NOT_UPLOADED';

/** A refused media request. */
export class MediaError extends ServiceError<MediaErrorCode> {}

export type MediaAsset = typeof mediaAssets.$inferSelect;

const UPLOAD_INPUT = z.object({
  fileName: z.string().trim().min(1).max(MEDIA_LIMITS.fileNameLength),
  contentType: z.enum(MEDIA_TYPES),
  byteSize: z.number().int().min(1).max(MEDIA_LIMITS.maxBytes),
});
export type MediaUploadInput = z.input<typeof UPLOAD_INPUT>;

/** An upload the browser may now send. */
export interface MediaUpload {
  readonly media: MediaAsset;
  /** POST the fields, then the file as `file`, to the URL, within the validity. */
  readonly form: UploadForm;
}

/**
 * Checks the person may manage images in a store (products area).
 *
 * @param client - The database client.
 * @param userId - The person.
 * @param storeId - The store.
 * @param required - View to read, edit to change.
 * @returns The store scope.
 * @throws MediaError `NOT_FOUND`, `FORBIDDEN`, `ARCHIVED`.
 */
async function requireMediaAccess(
  client: DatabaseClient,
  userId: string,
  storeId: string,
  required: RequiredAccess,
): Promise<StoreAreaScope> {
  const scope = await resolveStoreAreaScope(client, userId, storeId, 'products', required);
  if (typeof scope === 'string') throw new MediaError(scope);
  return scope;
}

/**
 * Reads one of the store's media rows.
 *
 * @param tx - The store's transaction.
 * @param mediaId - The media.
 * @returns The row.
 * @throws MediaError `NOT_FOUND`.
 */
async function requireMediaAsset(tx: TenantTransaction, mediaId: string): Promise<MediaAsset> {
  const [asset] = z.uuid().safeParse(mediaId).success
    ? await tx.select().from(mediaAssets).where(eq(mediaAssets.id, mediaId))
    : [];
  if (!asset) throw new MediaError('NOT_FOUND');
  return asset;
}

/**
 * Starts an upload: records a pending image and signs a form that lets the browser upload
 * exactly that file (its key, declared type and at most its declared size) for 10 minutes.
 *
 * @param client - The database client.
 * @param storage - Where files are stored.
 * @param userId - Who uploads (needs products: edit).
 * @param storeId - The store.
 * @param input - The file's name, type and size.
 * @returns The pending image and its upload form.
 * @throws MediaError `NOT_FOUND`, `FORBIDDEN`, `ARCHIVED`, `VALIDATION` (type not accepted, too large).
 * @see confirmMediaUpload - the step after the browser uploads.
 */
export async function requestMediaUpload(
  client: DatabaseClient,
  storage: MediaStorage,
  userId: string,
  storeId: string,
  input: MediaUploadInput,
): Promise<MediaUpload> {
  const scope = await requireMediaAccess(client, userId, storeId, 'edit');
  const parsed = parseServiceInput(
    UPLOAD_INPUT,
    input,
    (field) => new MediaError('VALIDATION', field),
  );
  const media = await runInTenantContext(client, scope.context, async (tx) => {
    // The key embeds the id, so take a time-ordered id first (as the table's default would).
    const [generated] = await tx.execute<{ id: string }>(sql`select uuidv7()::text as id`);
    const id = generated?.id ?? '';
    const [row] = await tx
      .insert(mediaAssets)
      .values({
        id,
        storeId,
        storageKey: `stores/${storeId}/media/${id}`,
        contentType: parsed.contentType,
        byteSize: parsed.byteSize,
        fileName: parsed.fileName,
        createdBy: userId,
      })
      .returning();
    if (!row) throw new Error('Media was not recorded.');
    return row;
  });
  const form = await storage.createUploadForm({
    key: media.storageKey,
    contentType: media.contentType,
    maxBytes: media.byteSize,
    expiresInSeconds: MEDIA_LIMITS.uploadTtlSeconds,
  });
  return { media, form };
}

/**
 * Tells what image some bytes really are, from the bytes themselves: an accepted type and
 * dimensions within the pixel limit (against decompression bombs).
 *
 * @param start - The file's first bytes (enough for its header).
 * @returns The type and dimensions, or `null` when it is not an accepted image.
 */
function checkImageBytes(
  start: Uint8Array,
): { contentType: MediaAsset['contentType']; width: number; height: number } | null {
  const contentType = detectImageType(start);
  if (!contentType) return null;
  try {
    const { width, height } = imageSize(start);
    if (!width || !height || width * height > MEDIA_LIMITS.maxPixels) return null;
    return { contentType, width, height };
  } catch {
    return null;
  }
}

/**
 * Reads what a stored file really is: its type from its first bytes and its dimensions.
 *
 * @param storage - Where files are stored.
 * @param asset - The pending image.
 * @param byteSize - Its stored size.
 * @returns The checked type and dimensions, or `null` when it is not an accepted image.
 */
async function readStoredImage(
  storage: MediaStorage,
  asset: MediaAsset,
  byteSize: number,
): Promise<{ contentType: MediaAsset['contentType']; width: number; height: number } | null> {
  const start = await storage.readObjectStart(
    asset.storageKey,
    Math.min(byteSize, MEDIA_LIMITS.headerBytes),
  );
  return checkImageBytes(start);
}

/**
 * Confirms an upload: checks the stored file's size and real type (from its bytes, not
 * its name) and reads its dimensions. A file that is not an accepted image, or larger than
 * declared, is deleted with its record.
 *
 * @param client - The database client.
 * @param storage - Where files are stored.
 * @param userId - Who uploaded (needs products: edit).
 * @param storeId - The store.
 * @param mediaId - The pending image.
 * @returns The ready image (as it was, when already confirmed).
 * @throws MediaError `NOT_FOUND`, `FORBIDDEN`, `ARCHIVED`, `NOT_UPLOADED` (nothing stored
 *   yet), `VALIDATION` (not an accepted image; deleted).
 * @see requestMediaUpload - the step before.
 */
export async function confirmMediaUpload(
  client: DatabaseClient,
  storage: MediaStorage,
  userId: string,
  storeId: string,
  mediaId: string,
): Promise<MediaAsset> {
  const scope = await requireMediaAccess(client, userId, storeId, 'edit');
  const asset = await runInTenantContext(client, scope.context, (tx) =>
    requireMediaAsset(tx, mediaId),
  );
  if (asset.status === 'ready') return asset;
  const stored = await storage.readObjectInfo(asset.storageKey);
  if (!stored) throw new MediaError('NOT_UPLOADED');
  const image =
    stored.byteSize <= asset.byteSize
      ? await readStoredImage(storage, asset, stored.byteSize)
      : null;
  if (!image) {
    await storage.deleteObject(asset.storageKey);
    await runInTenantContext(client, scope.context, (tx) =>
      tx.delete(mediaAssets).where(eq(mediaAssets.id, asset.id)),
    );
    throw new MediaError('VALIDATION', 'file');
  }
  const [ready] = await runInTenantContext(client, scope.context, (tx) =>
    tx
      .update(mediaAssets)
      .set({ status: 'ready', byteSize: stored.byteSize, ...image })
      .where(eq(mediaAssets.id, asset.id))
      .returning(),
  );
  if (!ready) throw new MediaError('NOT_FOUND');
  return ready;
}

/**
 * Deletes an image: its file and its record, and with it its place on any product.
 *
 * @param client - The database client.
 * @param storage - Where files are stored.
 * @param userId - Who deletes it (needs products: edit).
 * @param storeId - The store.
 * @param mediaId - The image.
 * @returns Resolves once deleted.
 * @throws MediaError `NOT_FOUND`, `FORBIDDEN`, `ARCHIVED`.
 */
export async function deleteMedia(
  client: DatabaseClient,
  storage: MediaStorage,
  userId: string,
  storeId: string,
  mediaId: string,
): Promise<void> {
  const scope = await requireMediaAccess(client, userId, storeId, 'edit');
  const asset = await runInTenantContext(client, scope.context, async (tx) => {
    const found = await requireMediaAsset(tx, mediaId);
    await tx.delete(mediaAssets).where(eq(mediaAssets.id, found.id));
    return found;
  });
  await storage.deleteObject(asset.storageKey);
}

/**
 * Reads the store's ready images among some ids, inside the caller's store transaction
 * (the catalog uses it to check and show a product's images). Pending images and other
 * stores' ids are left out.
 *
 * @param tx - A transaction in the store's context.
 * @param mediaIds - The images wanted.
 * @returns The ready ones found, in no particular order.
 */
export async function listReadyMedia(
  tx: TenantTransaction,
  mediaIds: readonly string[],
): Promise<MediaAsset[]> {
  if (mediaIds.length === 0) return [];
  return tx
    .select()
    .from(mediaAssets)
    .where(and(inArray(mediaAssets.id, [...mediaIds]), eq(mediaAssets.status, 'ready')));
}

/**
 * Deletes images' records inside the caller's store transaction (the worker's cleanups,
 * P2-09), and returns them so their files can be deleted once the transaction commits.
 * Ids already gone, or not the store's, are skipped.
 *
 * @param tx - A transaction in the store's context.
 * @param mediaIds - The images.
 * @param options - Which to delete.
 * @param options.status - Only images in this status (`pending` for an expired upload).
 * @returns The deleted records.
 * @see deleteMedia - deleting one image from the editor.
 */
export async function deleteMediaRecords(
  tx: TenantTransaction,
  mediaIds: readonly string[],
  options: { readonly status?: MediaAsset['status'] } = {},
): Promise<MediaAsset[]> {
  if (mediaIds.length === 0) return [];
  return tx
    .delete(mediaAssets)
    .where(
      and(
        inArray(mediaAssets.id, [...mediaIds]),
        options.status ? eq(mediaAssets.status, options.status) : undefined,
      ),
    )
    .returning();
}

/**
 * Saves images' alternative text, inside the caller's store transaction.
 *
 * @param tx - A transaction in the store's context.
 * @param texts - Image id and its text.
 * @returns Resolves once saved.
 */
export async function saveMediaAltTexts(
  tx: TenantTransaction,
  texts: readonly { readonly mediaId: string; readonly alt: string }[],
): Promise<void> {
  for (const { mediaId, alt } of texts) {
    await tx.update(mediaAssets).set({ alt }).where(eq(mediaAssets.id, mediaId));
  }
}

/**
 * Fetches an image from a public URL and stores it as one of the store's ready images (product
 * imports, P2-10). The URL is fetched safely (no internal addresses, size and time limited),
 * and the file is checked from its bytes like an upload.
 *
 * @param client - The database client.
 * @param storage - Where files are stored.
 * @param userId - Who imports (needs products: edit).
 * @param storeId - The store.
 * @param url - The image's URL.
 * @param options - Fetch limits (and, in tests only, private addresses).
 * @returns The ready image.
 * @throws MediaError `NOT_FOUND`, `FORBIDDEN`, `ARCHIVED`, `VALIDATION` (`url`: unreachable,
 *   refused, or not an accepted image).
 * @see fetchRemoteFile - the safe fetch.
 */
export async function importMediaFromUrl(
  client: DatabaseClient,
  storage: MediaStorage,
  userId: string,
  storeId: string,
  url: string,
  options: RemoteFetchOptions = {},
): Promise<MediaAsset> {
  const scope = await requireMediaAccess(client, userId, storeId, 'edit');
  let bytes: Uint8Array;
  try {
    ({ bytes } = await fetchRemoteFile(url, options));
  } catch (error) {
    if (error instanceof RemoteFetchError) throw new MediaError('VALIDATION', 'url');
    throw error;
  }
  const image = checkImageBytes(bytes.subarray(0, MEDIA_LIMITS.headerBytes));
  if (!image) throw new MediaError('VALIDATION', 'url');
  const fileName =
    decodeURIComponent(new URL(url).pathname.split('/').pop() ?? '').slice(
      0,
      MEDIA_LIMITS.fileNameLength,
    ) || 'image';
  return runInTenantContext(client, scope.context, async (tx) => {
    const [generated] = await tx.execute<{ id: string }>(sql`select uuidv7()::text as id`);
    const id = generated?.id ?? '';
    const storageKey = `stores/${storeId}/media/${id}`;
    await storage.putObject(storageKey, bytes, image.contentType);
    const [row] = await tx
      .insert(mediaAssets)
      .values({
        id,
        storeId,
        storageKey,
        status: 'ready',
        byteSize: bytes.byteLength,
        fileName,
        createdBy: userId,
        ...image,
      })
      .returning();
    if (!row) throw new Error('Media was not recorded.');
    return row;
  });
}
