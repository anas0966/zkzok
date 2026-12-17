// Media test helpers (docs/tasks/P2-03-media.md): the test bucket on the local SeaweedFS,
// imgproxy, real image bytes, and a browser-like upload with a signed form.
import {
  createImgproxyUrlBuilder,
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
