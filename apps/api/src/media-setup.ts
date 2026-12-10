/**
 * `pnpm media:setup` (part of `pnpm dev:up`): creates the development media bucket, and
 * the test one, with uploads allowed only from the admin's origin. At launch the bucket is
 * infrastructure, not created by the application (ADR-0017).
 * @module api
 */
import { ensureMediaBucket } from '@zkzok/core/media';
import { readMediaConfig } from './media-config.ts';

const { storage, appUrl } = readMediaConfig(process.env);
const buckets = [storage.bucket, process.env['TEST_MEDIA_S3_BUCKET']].filter(
  (bucket): bucket is string => Boolean(bucket),
);
for (const bucket of buckets) {
  await ensureMediaBucket({ ...storage, bucket }, [appUrl]);
  console.warn(`✓ Media bucket ready: ${bucket} (uploads from ${appUrl})`);
}
