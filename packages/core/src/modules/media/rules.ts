/**
 * Pure rules of the media module (P2-03): the image types accepted and their limits, the
 * widths images are served at, and telling an image's real type from its first bytes.
 * Dependency-free, so the admin checks a file exactly as the server will.
 * @module media
 */

/** Image types accepted, by MIME type. No SVG: it can carry scripts. */
export const MEDIA_TYPES = [
  'image/jpeg',
  'image/png',
  'image/webp',
  'image/avif',
  'image/gif',
] as const;
export type MediaType = (typeof MEDIA_TYPES)[number];

/** Limits on uploads and on a product's images. */
export const MEDIA_LIMITS = {
  /** Largest file, in bytes (20 MB). */
  maxBytes: 20_000_000,
  /** Largest image, in pixels (width × height), against decompression bombs. */
  maxPixels: 50_000_000,
  /** How long an upload form stays valid, in seconds. */
  uploadTtlSeconds: 600,
  /** Bytes read from the start of a file to tell its type and size. */
  headerBytes: 512_000,
  /** Images on one product. */
  perProduct: 50,
  /** Alternative text, in characters. */
  altLength: 512,
  /** File name as given, in characters (kept for the merchant, never used as a path). */
  fileNameLength: 255,
} as const;

/** Widths images are served at; any other width is refused, so caches stay small. */
export const MEDIA_WIDTHS = [64, 128, 256, 512, 768, 1024, 1536, 2048] as const;
export type MediaWidth = (typeof MEDIA_WIDTHS)[number];

/** Formats an image can be served in; `original` keeps its own. */
export const MEDIA_FORMATS = ['avif', 'webp', 'original'] as const;
export type MediaFormat = (typeof MEDIA_FORMATS)[number];

/**
 * Tells whether bytes start with an ASCII text at an offset.
 *
 * @param bytes - The file's first bytes.
 * @param offset - Where the text should start.
 * @param text - The expected text.
 * @returns True when it is there.
 */
function hasAsciiAt(bytes: Uint8Array, offset: number, text: string): boolean {
  if (bytes.length < offset + text.length) return false;
  for (let index = 0; index < text.length; index += 1) {
    if (bytes[offset + index] !== text.charCodeAt(index)) return false;
  }
  return true;
}

/**
 * Tells an image's real type from its first bytes ("magic numbers"), whatever its name or
 * declared type say.
 *
 * @param bytes - At least the file's first 16 bytes.
 * @returns The type, or `null` when it is not an accepted image.
 */
export function detectImageType(bytes: Uint8Array): MediaType | null {
  if (bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return 'image/jpeg';
  if (hasAsciiAt(bytes, 1, 'PNG') && bytes[0] === 0x89 && bytes[4] === 0x0d && bytes[5] === 0x0a) {
    return 'image/png';
  }
  if (hasAsciiAt(bytes, 0, 'GIF87a') || hasAsciiAt(bytes, 0, 'GIF89a')) return 'image/gif';
  if (hasAsciiAt(bytes, 0, 'RIFF') && hasAsciiAt(bytes, 8, 'WEBP')) return 'image/webp';
  if (
    hasAsciiAt(bytes, 4, 'ftyp') &&
    (hasAsciiAt(bytes, 8, 'avif') || hasAsciiAt(bytes, 8, 'avis'))
  ) {
    return 'image/avif';
  }
  return null;
}

/** Document types accepted for business verification (P5-03), by MIME type. */
export const DOCUMENT_TYPES = ['application/pdf', 'image/jpeg', 'image/png'] as const;
export type DocumentType = (typeof DOCUMENT_TYPES)[number];

/**
 * Tells a document's real type from its first bytes: a PDF, or a JPEG or PNG photo of it
 * (P5-03). Other images, and anything else, are refused.
 *
 * @param bytes - At least the file's first 16 bytes.
 * @returns The type, or `null` when it is not an accepted document.
 * @see detectImageType - the photos.
 */
export function detectDocumentType(bytes: Uint8Array): DocumentType | null {
  if (hasAsciiAt(bytes, 0, '%PDF-')) return 'application/pdf';
  const image = detectImageType(bytes);
  return image === 'image/jpeg' || image === 'image/png' ? image : null;
}
