/**
 * Media configuration from the environment (P2-03): object storage (S3 API; SeaweedFS
 * locally, ADR-0017) and imgproxy. Read by the API, `pnpm media:setup`, and the worker
 * (P2-09), so it lives with the media module.
 * @module media
 */
import { loadConfig } from '@zkzok/config';
import type { ImgproxyConfig } from './delivery.ts';
import type { MediaStorageConfig } from './storage.ts';
import { z } from 'zod';

/** Every media variable. Hex secrets as imgproxy takes them. */
const MEDIA_CONFIG = z.object({
  /** The S3 API as the server reaches it; unset for AWS S3 itself. */
  MEDIA_S3_ENDPOINT: z.url({ protocol: /^https?$/ }).optional(),
  /** The S3 API as browsers reach it, for upload forms; defaults to the endpoint. */
  MEDIA_S3_PUBLIC_ENDPOINT: z.url({ protocol: /^https?$/ }).optional(),
  MEDIA_S3_REGION: z.string().min(1),
  MEDIA_S3_BUCKET: z.string().regex(/^[a-z0-9][a-z0-9.-]{1,61}[a-z0-9]$/u),
  MEDIA_S3_ACCESS_KEY_ID: z.string().min(1),
  MEDIA_S3_SECRET_ACCESS_KEY: z.string().min(1),
  MEDIA_S3_FORCE_PATH_STYLE: z.stringbool().default(false),
  MEDIA_IMGPROXY_URL: z.url({ protocol: /^https?$/ }),
  MEDIA_IMGPROXY_KEY: z.string().regex(/^(?:[0-9a-f]{2})+$/u),
  MEDIA_IMGPROXY_SALT: z.string().regex(/^(?:[0-9a-f]{2})+$/u),
  /** Public origin of the admin: the only origin allowed to upload from a browser. */
  APP_URL: z.url({ protocol: /^https?$/ }).transform((value) => new URL(value).origin),
});

/**
 * Reads and validates the media configuration.
 *
 * @param environment - Usually `process.env`.
 * @returns The storage and imgproxy settings, and the admin's origin.
 * @throws ConfigError naming every missing or invalid variable, without values.
 * @see loadConfig - validation and error format.
 */
export function readMediaConfig(environment: Readonly<Record<string, string | undefined>>): {
  readonly storage: MediaStorageConfig;
  readonly imgproxy: ImgproxyConfig;
  readonly appUrl: string;
} {
  const config = loadConfig(MEDIA_CONFIG, environment);
  return {
    storage: {
      endpoint: config.MEDIA_S3_ENDPOINT,
      publicEndpoint: config.MEDIA_S3_PUBLIC_ENDPOINT,
      region: config.MEDIA_S3_REGION,
      bucket: config.MEDIA_S3_BUCKET,
      accessKeyId: config.MEDIA_S3_ACCESS_KEY_ID,
      secretAccessKey: config.MEDIA_S3_SECRET_ACCESS_KEY,
      forcePathStyle: config.MEDIA_S3_FORCE_PATH_STYLE,
    },
    imgproxy: {
      baseUrl: config.MEDIA_IMGPROXY_URL,
      key: config.MEDIA_IMGPROXY_KEY,
      salt: config.MEDIA_IMGPROXY_SALT,
      bucket: config.MEDIA_S3_BUCKET,
    },
    appUrl: config.APP_URL,
  };
}
