// Media test helpers (docs/tasks/P2-03-media.md): the test bucket on the local SeaweedFS,
// imgproxy, real image bytes, and a browser-like upload with a signed form.
import { deflateSync } from 'node:zlib';
import {
  createImgproxyUrlBuilder,
  createS3MediaStorage,
  type MediaStorageConfig,
  type UploadForm,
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

// CRC-32 table for PNG chunks.
const CRC_TABLE = Array.from({ length: 256 }, (_, index) => {
  let value = index;
  for (let bit = 0; bit < 8; bit += 1) value = value & 1 ? 0xedb88320 ^ (value >>> 1) : value >>> 1;
  return value >>> 0;
});

// One PNG chunk with its length and CRC.
function createPngChunk(type: string, content: Buffer): Buffer {
  const typed = Buffer.concat([Buffer.from(type, 'ascii'), content]);
  let crc = ~0;
  for (const byte of typed) crc = (CRC_TABLE[(crc ^ byte) & 0xff] ?? 0) ^ (crc >>> 8);
  const length = Buffer.alloc(4);
  length.writeUInt32BE(content.length);
  const checksum = Buffer.alloc(4);
  checksum.writeUInt32BE(~crc >>> 0);
  return Buffer.concat([length, typed, checksum]);
}

// A real red PNG of the given size; `claimed` writes other dimensions in its header only.
export function createPng(width: number, height: number, claimed?: [number, number]): Buffer {
  const header = Buffer.alloc(13);
  header.writeUInt32BE(claimed?.[0] ?? width, 0);
  header.writeUInt32BE(claimed?.[1] ?? height, 4);
  header[8] = 8;
  header[9] = 2;
  const rows = Buffer.alloc((width * 3 + 1) * height);
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) rows[y * (width * 3 + 1) + 1 + x * 3] = 255;
  }
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    createPngChunk('IHDR', header),
    createPngChunk('IDAT', deflateSync(rows)),
    createPngChunk('IEND', Buffer.alloc(0)),
  ]);
}

// Uploads a file as a browser would: the signed fields, then the file.
export async function uploadWithForm(
  form: UploadForm,
  body: Uint8Array<ArrayBuffer>,
  contentType: string,
): Promise<Response> {
  const payload = new FormData();
  for (const [name, value] of Object.entries(form.fields)) payload.append(name, value);
  payload.append('file', new Blob([body], { type: contentType }));
  return fetch(form.url, { method: 'POST', body: payload });
}
