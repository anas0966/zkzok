/**
 * Object storage for media behind one interface (ADR-0017): S3 through the AWS SDK, so
 * SeaweedFS locally and AWS S3 at launch differ only in configuration. Browsers upload
 * straight to storage with a signed POST form; the server only reads what it must check.
 * @module media
 */
import {
  CreateBucketCommand,
  DeleteObjectCommand,
  GetObjectCommand,
  HeadBucketCommand,
  HeadObjectCommand,
  PutBucketCorsCommand,
  PutObjectCommand,
  S3Client,
} from '@aws-sdk/client-s3';
import { createPresignedPost } from '@aws-sdk/s3-presigned-post';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';

/** Where and how to reach the storage. */
export interface MediaStorageConfig {
  /** The S3 API as the server reaches it; omitted for AWS S3 itself. */
  readonly endpoint?: string | undefined;
  /** The S3 API as browsers reach it, for upload forms; defaults to `endpoint`. */
  readonly publicEndpoint?: string | undefined;
  readonly region: string;
  readonly bucket: string;
  readonly accessKeyId: string;
  readonly secretAccessKey: string;
  /** Path-style addresses (`host/bucket/key`), which SeaweedFS needs. */
  readonly forcePathStyle: boolean;
}

/** A signed upload form: POST these fields, then the file, to the URL. */
export interface UploadForm {
  readonly url: string;
  readonly fields: Readonly<Record<string, string>>;
}

/** What storage knows about a stored file. */
export interface StoredObject {
  readonly byteSize: number;
}

/** The storage operations media services use; tests may pass their own. */
export interface MediaStorage {
  /** The bucket media lives in (imgproxy reads it as `s3://<bucket>/<key>`). */
  readonly bucket: string;
  /**
   * Signs a form that uploads exactly one file to one key, of one type, up to a size.
   *
   * @param upload - The key, type, largest size and how long the form is valid.
   * @returns The form.
   */
  createUploadForm(upload: {
    readonly key: string;
    readonly contentType: string;
    readonly maxBytes: number;
    readonly expiresInSeconds: number;
  }): Promise<UploadForm>;
  /**
   * Signs a link that downloads a private object for a short time (the platform's document
   * review, P5-04), for the address browsers use.
   *
   * @param key - The object.
   * @param expiresInSeconds - How long the link works.
   * @returns The link.
   */
  createReadUrl(key: string, expiresInSeconds: number): Promise<string>;
  /**
   * Reads a stored file's size.
   *
   * @param key - The file.
   * @returns Its size, or `null` when nothing is stored there.
   */
  readObjectInfo(key: string): Promise<StoredObject | null>;
  /**
   * Reads the start of a stored file.
   *
   * @param key - The file.
   * @param length - How many bytes at most.
   * @returns The bytes.
   */
  readObjectStart(key: string, length: number): Promise<Uint8Array>;
  /**
   * Stores a file the server produced itself (an image fetched for an import, P2-10).
   *
   * @param key - Where to store it.
   * @param bytes - The file.
   * @param contentType - Its checked type.
   * @returns Resolves once stored.
   */
  putObject(key: string, bytes: Uint8Array, contentType: string): Promise<void>;
  /**
   * Deletes a stored file (nothing happens when it is not there).
   *
   * @param key - The file.
   * @returns Resolves once deleted.
   */
  deleteObject(key: string): Promise<void>;
}

/**
 * Builds an S3 client for an endpoint.
 *
 * @param config - The storage configuration.
 * @param endpoint - The endpoint to use (server or public).
 * @returns The client.
 */
function createS3Client(config: MediaStorageConfig, endpoint: string | undefined): S3Client {
  return new S3Client({
    ...(endpoint ? { endpoint } : {}),
    region: config.region,
    forcePathStyle: config.forcePathStyle,
    credentials: { accessKeyId: config.accessKeyId, secretAccessKey: config.secretAccessKey },
  });
}

/**
 * Tells whether an S3 error means "no such object".
 *
 * @param error - What the SDK threw.
 * @returns True for a missing object.
 */
function isMissingObject(error: unknown): boolean {
  const record = error as { name?: string; $metadata?: { httpStatusCode?: number } } | null;
  return (
    record?.name === 'NotFound' ||
    record?.name === 'NoSuchKey' ||
    record?.$metadata?.httpStatusCode === 404
  );
}

/**
 * Creates media storage over the S3 API.
 *
 * @param config - Where the storage is and its credentials.
 * @returns The storage.
 * @see ensureMediaBucket - creating the bucket in development.
 */
export function createS3MediaStorage(config: MediaStorageConfig): MediaStorage {
  const client = createS3Client(config, config.endpoint);
  // Forms are signed for the address browsers use; the signature does not cover the host.
  const publicClient = config.publicEndpoint
    ? createS3Client(config, config.publicEndpoint)
    : client;
  const { bucket } = config;
  return {
    bucket,
    async createUploadForm({ key, contentType, maxBytes, expiresInSeconds }) {
      const form = await createPresignedPost(publicClient, {
        Bucket: bucket,
        Key: key,
        Conditions: [
          ['content-length-range', 1, maxBytes],
          ['eq', '$Content-Type', contentType],
        ],
        Fields: { 'Content-Type': contentType },
        Expires: expiresInSeconds,
      });
      return { url: form.url, fields: form.fields };
    },
    async createReadUrl(key, expiresInSeconds) {
      return getSignedUrl(publicClient, new GetObjectCommand({ Bucket: bucket, Key: key }), {
        expiresIn: expiresInSeconds,
      });
    },
    async readObjectInfo(key) {
      try {
        const head = await client.send(new HeadObjectCommand({ Bucket: bucket, Key: key }));
        return { byteSize: head.ContentLength ?? 0 };
      } catch (error) {
        if (isMissingObject(error)) return null;
        throw error;
      }
    },
    async readObjectStart(key, length) {
      const object = await client.send(
        new GetObjectCommand({ Bucket: bucket, Key: key, Range: `bytes=0-${String(length - 1)}` }),
      );
      return object.Body ? object.Body.transformToByteArray() : new Uint8Array();
    },
    async putObject(key, bytes, contentType) {
      await client.send(
        new PutObjectCommand({ Bucket: bucket, Key: key, Body: bytes, ContentType: contentType }),
      );
    },
    async deleteObject(key) {
      await client.send(new DeleteObjectCommand({ Bucket: bucket, Key: key }));
    },
  };
}

/**
 * Creates the media bucket if missing and lets only the admin's origins upload to it from
 * a browser (CORS). For development and tests; at launch the bucket is infrastructure.
 *
 * @param config - Where the storage is and its credentials.
 * @param allowedOrigins - Origins allowed to POST uploads, e.g. the admin's.
 * @returns Resolves once the bucket is ready.
 */
export async function ensureMediaBucket(
  config: MediaStorageConfig,
  allowedOrigins: readonly string[],
): Promise<void> {
  const client = createS3Client(config, config.endpoint);
  try {
    await client.send(new HeadBucketCommand({ Bucket: config.bucket }));
  } catch (error) {
    if (!isMissingObject(error)) throw error;
    await client.send(new CreateBucketCommand({ Bucket: config.bucket }));
  }
  await client.send(
    new PutBucketCorsCommand({
      Bucket: config.bucket,
      CORSConfiguration: {
        CORSRules: [
          {
            AllowedOrigins: [...allowedOrigins],
            AllowedMethods: ['POST'],
            AllowedHeaders: ['*'],
            MaxAgeSeconds: 3600,
          },
        ],
      },
    }),
  );
  client.destroy();
}
