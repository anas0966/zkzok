// Media against the real test database, SeaweedFS and imgproxy (docs/tasks/P2-03-media.md):
// signed uploads, checks from the file's bytes, deletion, product images and isolation.
import { randomUUID } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import {
  CatalogError,
  createProduct,
  findProduct,
  setProductMedia,
} from '../src/modules/catalog/index.ts';
import {
  MediaError,
  confirmMediaUpload,
  deleteMedia,
  requestMediaUpload,
  type MediaUploadInput,
} from '../src/modules/media/index.ts';
import { archiveStore } from '../src/modules/stores/index.ts';
import { createPng, imgproxy, storage, uploadWithForm } from './media-harness.ts';
import { addMemberWithRole, client, createCatalogStore, readItem } from './store-harness.ts';

// The error a call throws, of the expected class.
async function catchError<E extends Error>(
  work: Promise<unknown>,
  type: new (...args: never[]) => E,
): Promise<E> {
  try {
    await work;
  } catch (error) {
    if (error instanceof type) return error;
    throw error;
  }
  throw new Error(`expected a ${type.name}`);
}

// Asks to upload a file, uploads it as a browser would, and confirms it.
async function uploadImage(
  owner: string,
  storeId: string,
  body: Buffer,
  declared: Partial<MediaUploadInput> = {},
) {
  const input = {
    fileName: 'shirt.png',
    contentType: 'image/png',
    byteSize: body.length,
    ...declared,
  } as const;
  const { media, form } = await requestMediaUpload(client, storage, owner, storeId, input);
  const response = await uploadWithForm(form, new Uint8Array(body), input.contentType);
  return { media, response };
}

describe('uploading images', () => {
  it('uploads straight to storage, then reads the real type and size from the file', async () => {
    const { owner, storeId } = await createCatalogStore();
    const png = createPng(40, 30);
    const { media, response } = await uploadImage(owner, storeId, png);
    expect(response.status).toBe(204);
    expect(media).toMatchObject({
      status: 'pending',
      storageKey: `stores/${storeId}/media/${media.id}`,
    });
    const ready = await confirmMediaUpload(client, storage, owner, storeId, media.id);
    expect(ready).toMatchObject({
      status: 'ready',
      contentType: 'image/png',
      byteSize: png.length,
      width: 40,
      height: 30,
      fileName: 'shirt.png',
      createdBy: owner,
    });
    expect(await confirmMediaUpload(client, storage, owner, storeId, media.id)).toEqual(ready);

    const served = await fetch(
      imgproxy.buildImageUrl(ready.storageKey, { width: 64, format: 'webp' }),
    );
    expect(served.status).toBe(200);
    expect(served.headers.get('content-type')).toBe('image/webp');
    const forged = imgproxy
      .buildImageUrl(ready.storageKey, { width: 64, format: 'webp' })
      .replace(/\/[\w-]{20,}\//u, '/AAAA/');
    expect((await fetch(forged)).status).toBe(403);
  });

  it('refuses a file that is not an accepted image, deleting it', async () => {
    const { owner, storeId } = await createCatalogStore();
    const svg = Buffer.from(
      '<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>',
    );
    const { media, response } = await uploadImage(owner, storeId, svg);
    expect(response.status).toBe(204);
    const refused = await catchError(
      confirmMediaUpload(client, storage, owner, storeId, media.id),
      MediaError,
    );
    expect([refused.code, refused.field]).toEqual(['VALIDATION', 'file']);
    expect(await storage.readObjectInfo(media.storageKey)).toBeNull();
    const gone = await catchError(
      confirmMediaUpload(client, storage, owner, storeId, media.id),
      MediaError,
    );
    expect(gone.code).toBe('NOT_FOUND');
  });

  it('refuses images too large to decode safely', async () => {
    const { owner, storeId } = await createCatalogStore();
    const bomb = createPng(2, 2, [10_000, 10_000]);
    const { media } = await uploadImage(owner, storeId, bomb);
    const refused = await catchError(
      confirmMediaUpload(client, storage, owner, storeId, media.id),
      MediaError,
    );
    expect(refused.code).toBe('VALIDATION');
  });

  it('lets storage refuse a file larger than declared, and refuses bad requests up front', async () => {
    const { owner, storeId } = await createCatalogStore();
    const png = createPng(10, 10);
    const { media, response } = await uploadImage(owner, storeId, png, {
      byteSize: png.length - 1,
    });
    expect(response.status).toBe(400);
    const missing = await catchError(
      confirmMediaUpload(client, storage, owner, storeId, media.id),
      MediaError,
    );
    expect(missing.code).toBe('NOT_UPLOADED');
    for (const [input, field] of [
      [{ fileName: 'a.svg', contentType: 'image/svg+xml', byteSize: 10 }, 'contentType'],
      [{ fileName: 'a.png', contentType: 'image/png', byteSize: 20_000_001 }, 'byteSize'],
      [{ fileName: ' ', contentType: 'image/png', byteSize: 10 }, 'fileName'],
    ] as const) {
      const error = await catchError(
        requestMediaUpload(client, storage, owner, storeId, input as unknown as MediaUploadInput),
        MediaError,
      );
      expect([error.code, error.field]).toEqual(['VALIDATION', field]);
    }
  });

  it('needs products: edit, hides other stores’ media, and freezes archived stores', async () => {
    const { owner, storeId, accountId } = await createCatalogStore();
    const support = await addMemberWithRole(owner, accountId, storeId, 'support');
    const input = { fileName: 'a.png', contentType: 'image/png', byteSize: 10 } as const;
    expect(
      (await catchError(requestMediaUpload(client, storage, support, storeId, input), MediaError))
        .code,
    ).toBe('FORBIDDEN');
    const { media } = await requestMediaUpload(client, storage, owner, storeId, input);
    const other = await createCatalogStore();
    const hidden = await catchError(
      confirmMediaUpload(client, storage, other.owner, other.storeId, media.id),
      MediaError,
    );
    expect(hidden.code).toBe('NOT_FOUND');
    const sameAccount = await createCatalogStore(owner, accountId);
    const elsewhere = await catchError(
      deleteMedia(client, storage, owner, sameAccount.storeId, media.id),
      MediaError,
    );
    expect(elsewhere.code).toBe('NOT_FOUND');
    await archiveStore(client, owner, storeId);
    expect(
      (await catchError(requestMediaUpload(client, storage, owner, storeId, input), MediaError))
        .code,
    ).toBe('ARCHIVED');
  });
});

describe('a product’s images', () => {
  it('orders images with their alternative text, and takes deleted images off', async () => {
    const { owner, storeId } = await createCatalogStore();
    const product = await createProduct(client, owner, storeId, {
      title: 'Shirt',
      variants: [{ priceMinor: 1 }],
    });
    const uploaded = [];
    for (const size of [20, 30]) {
      const { media } = await uploadImage(owner, storeId, createPng(size, size));
      uploaded.push(await confirmMediaUpload(client, storage, owner, storeId, media.id));
    }
    const [first, second] = [readItem(uploaded, 0), readItem(uploaded, 1)];
    const saved = await setProductMedia(client, owner, storeId, product.product.id, [
      { mediaId: second.id, alt: 'Back' },
      { mediaId: first.id, alt: ' Front ' },
    ]);
    expect(saved.map((image) => [image.id, image.position, image.alt])).toEqual([
      [second.id, 0, 'Back'],
      [first.id, 1, 'Front'],
    ]);
    expect(
      (await findProduct(client, owner, storeId, product.product.id)).media.map(
        (image) => image.id,
      ),
    ).toEqual([second.id, first.id]);

    await deleteMedia(client, storage, owner, storeId, second.id);
    expect(await storage.readObjectInfo(second.storageKey)).toBeNull();
    expect(
      (await findProduct(client, owner, storeId, product.product.id)).media.map(
        (image) => image.id,
      ),
    ).toEqual([first.id]);
    expect(await setProductMedia(client, owner, storeId, product.product.id, [])).toEqual([]);
  });

  it('accepts only the store’s ready images', async () => {
    const { owner, storeId } = await createCatalogStore();
    const product = await createProduct(client, owner, storeId, {
      title: 'Shirt',
      variants: [{ priceMinor: 1 }],
    });
    const input = { fileName: 'a.png', contentType: 'image/png', byteSize: 10 } as const;
    const pending = await requestMediaUpload(client, storage, owner, storeId, input);
    const other = await createCatalogStore();
    const theirs = await uploadImage(other.owner, other.storeId, createPng(5, 5));
    const theirsReady = await confirmMediaUpload(
      client,
      storage,
      other.owner,
      other.storeId,
      theirs.media.id,
    );
    for (const mediaId of [pending.media.id, theirsReady.id, randomUUID()]) {
      const error = await catchError(
        setProductMedia(client, owner, storeId, product.product.id, [{ mediaId }]),
        CatalogError,
      );
      expect([error.code, error.field]).toEqual(['VALIDATION', '0.mediaId']);
    }
  });
});
