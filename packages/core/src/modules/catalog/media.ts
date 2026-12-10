/**
 * A product's images (P2-03): which of the store's uploaded images it shows, in what order,
 * with what alternative text. The images themselves are the media module's.
 * @module catalog
 */
import { runInTenantContext, type DatabaseClient } from '@zkzok/db';
import { eq } from 'drizzle-orm';
import { z } from 'zod';
import { MEDIA_LIMITS, listReadyMedia, saveMediaAltTexts } from '../media/index.ts';
import {
  CatalogError,
  requireCatalogAccess,
  requireProductDetails,
  type ProductImage,
} from './access.ts';
import { parseCatalogInput } from './inputs.ts';
import { productMedia } from './schema.ts';

const PRODUCT_MEDIA_INPUT = z
  .array(
    z.object({
      mediaId: z.uuid(),
      alt: z.string().trim().max(MEDIA_LIMITS.altLength).default(''),
    }),
  )
  .max(MEDIA_LIMITS.perProduct)
  .refine((items) => new Set(items.map((item) => item.mediaId)).size === items.length, 'duplicate');
export type ProductMediaInput = z.input<typeof PRODUCT_MEDIA_INPUT>;

/**
 * Sets a product's images: the store's ready images in the order given, each with its
 * alternative text; images left out are taken off the product (not deleted).
 *
 * @param client - The database client.
 * @param userId - Who saves them (needs products: edit).
 * @param storeId - The store.
 * @param productId - The product.
 * @param items - Image ids in order, with their alternative text (up to 50).
 * @returns The product's images in order.
 * @throws CatalogError `NOT_FOUND`, `FORBIDDEN`, `ARCHIVED`, `VALIDATION` (`<index>.mediaId`
 *   for an image that is not one of the store's ready images).
 */
export async function setProductMedia(
  client: DatabaseClient,
  userId: string,
  storeId: string,
  productId: string,
  items: ProductMediaInput,
): Promise<ProductImage[]> {
  const scope = await requireCatalogAccess(client, userId, storeId, 'edit');
  const parsed = parseCatalogInput(PRODUCT_MEDIA_INPUT, items);
  return runInTenantContext(client, scope.context, async (tx) => {
    await requireProductDetails(tx, productId);
    const ready = new Set(
      (
        await listReadyMedia(
          tx,
          parsed.map((item) => item.mediaId),
        )
      ).map((asset) => asset.id),
    );
    const unknown = parsed.findIndex((item) => !ready.has(item.mediaId));
    if (unknown >= 0) throw new CatalogError('VALIDATION', `${String(unknown)}.mediaId`);
    await tx.delete(productMedia).where(eq(productMedia.productId, productId));
    if (parsed.length > 0) {
      await tx
        .insert(productMedia)
        .values(
          parsed.map((item, position) => ({ storeId, productId, mediaId: item.mediaId, position })),
        );
      await saveMediaAltTexts(tx, parsed);
    }
    return (await requireProductDetails(tx, productId)).media;
  });
}
