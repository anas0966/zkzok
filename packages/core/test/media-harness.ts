// Media test helpers (docs/tasks/P2-03-media.md): the test bucket on the local SeaweedFS,
// imgproxy, real image bytes, a browser-like upload with a signed form, and a ready image
// recorded directly.
import { randomUUID } from 'node:crypto';
import { runInTenantContext } from '@zkzok/db';
import { client } from './store-harness.ts';
import {
  createImgproxyUrlBuilder,
  mediaAssets,
  createS3MediaStorage,
  type MediaStorageConfig,
} from '../src/modules/media/index.ts';

// Reads a variable the media tests need (from .env, loaded by the test setup).
function readVariable(name: string): string {
  const value = process.env[name];
  if (!value) throw new Error(`${name} is not set; run pnpm dev:up.`);
  return value;
}

export const storageConfig: MediaStorageConfig = {
  endpoint: readVariable('MEDIA_S3_ENDPOINT'),
  publicEndpoint: readVariable('MEDIA_S3_PUBLIC_ENDPOINT'),
  region: readVariable('MEDIA_S3_REGION'),
  bucket: readVariable('TEST_MEDIA_S3_BUCKET'),
  accessKeyId: readVariable('MEDIA_S3_ACCESS_KEY_ID'),
  secretAccessKey: readVariable('MEDIA_S3_SECRET_ACCESS_KEY'),
  forcePathStyle: true,
};

export const storage = createS3MediaStorage(storageConfig);

export const imgproxy = createImgproxyUrlBuilder({
  baseUrl: readVariable('MEDIA_IMGPROXY_URL'),
  key: readVariable('MEDIA_IMGPROXY_KEY'),
  salt: readVariable('MEDIA_IMGPROXY_SALT'),
  bucket: storageConfig.bucket,
});

export { createPng, uploadWithForm } from '@zkzok/testing/images';

/**
 * Records a ready image of a store (800 × 600), as a confirmed upload leaves it, without
 * uploading a file.
 *
 * @param storeId - The store.
 * @param alt - Its alternative text.
 * @returns The image's id.
 */
export async function addReadyImage(storeId: string, alt = 'image'): Promise<string> {
  const [row] = await runInTenantContext(client, { storeId }, (tx) =>
    tx
      .insert(mediaAssets)
      .values({
        storeId,
        storageKey: `stores/${storeId}/media/${randomUUID()}`,
        status: 'ready',
        contentType: 'image/png',
        byteSize: 100,
        width: 800,
        height: 600,
        fileName: 'image.png',
        alt,
      })
      .returning({ id: mediaAssets.id }),
  );
  return row?.id ?? '';
}
