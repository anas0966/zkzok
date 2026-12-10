/**
 * Links to stored images at a given width and format (P2-03): signed imgproxy URLs now,
 * Cloudflare Images at launch, behind one interface. Signing means nobody can ask for
 * arbitrary sizes (which would burn CPU) or for images outside the media bucket.
 * @module media
 */
import { createHmac } from 'node:crypto';
import { MEDIA_WIDTHS, type MediaFormat, type MediaWidth } from './rules.ts';

/** How an image is asked for. */
export interface ImageVariant {
  readonly width: MediaWidth;
  readonly format: MediaFormat;
}

/** Builds the link that serves a stored image as asked. */
export interface MediaUrlBuilder {
  /**
   * Builds a link to a stored image.
   *
   * @param key - The image's storage key.
   * @param variant - Width and format.
   * @returns The URL.
   */
  buildImageUrl(key: string, variant: ImageVariant): string;
}

/** Where imgproxy is and its signing secrets (hex, as imgproxy takes them). */
export interface ImgproxyConfig {
  readonly baseUrl: string;
  readonly key: string;
  readonly salt: string;
  /** The media bucket, read as `s3://<bucket>/<key>`. */
  readonly bucket: string;
}

/**
 * Creates a builder of signed imgproxy links: the image fitted to the width (never
 * enlarged), in the format asked.
 *
 * @param config - imgproxy's address and secrets.
 * @returns The builder.
 * @throws Error from `buildImageUrl` for a width not in `MEDIA_WIDTHS`.
 */
export function createImgproxyUrlBuilder(config: ImgproxyConfig): MediaUrlBuilder {
  const key = Buffer.from(config.key, 'hex');
  const salt = Buffer.from(config.salt, 'hex');
  const base = config.baseUrl.replace(/\/+$/u, '');
  return {
    buildImageUrl(storageKey, { width, format }) {
      if (!MEDIA_WIDTHS.includes(width)) throw new Error(`Width ${String(width)} is not offered.`);
      const source = Buffer.from(`s3://${config.bucket}/${storageKey}`).toString('base64url');
      const extension = format === 'original' ? '' : `.${format}`;
      const path = `/rs:fit:${String(width)}:0:0/${source}${extension}`;
      const signature = createHmac('sha256', key).update(salt).update(path).digest('base64url');
      return `${base}/${signature}${path}`;
    },
  };
}
