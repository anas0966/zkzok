/**
 * Real image bytes and a browser-like upload, for tests and seeds that need product images
 * (P2-03 media tests; the storefront's pages, P3-04a).
 * @module testing
 */
import { deflateSync } from 'node:zlib';

/** CRC-32 table for PNG chunks. */
const CRC_TABLE = Array.from({ length: 256 }, (_, index) => {
  let value = index;
  for (let bit = 0; bit < 8; bit += 1) value = value & 1 ? 0xedb88320 ^ (value >>> 1) : value >>> 1;
  return value >>> 0;
});

/**
 * Builds one PNG chunk with its length and CRC.
 *
 * @param type - The chunk type (`IHDR`…).
 * @param content - Its data.
 * @returns The chunk.
 */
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

/**
 * Builds a real red PNG of the given size.
 *
 * @param width - Its width in pixels.
 * @param height - Its height in pixels.
 * @param claimed - Other dimensions to write in its header only (to test checks).
 * @returns The PNG's bytes.
 */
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

/**
 * Uploads a file as a browser would: the signed form's fields, then the file.
 *
 * @param form - Where to send it and the signed fields (the media module's upload form).
 * @param body - The file's bytes.
 * @param contentType - Its type.
 * @returns The storage's answer.
 */
export async function uploadWithForm(
  form: { readonly url: string; readonly fields: Readonly<Record<string, string>> },
  body: Uint8Array<ArrayBuffer>,
  contentType: string,
): Promise<Response> {
  const payload = new FormData();
  for (const [name, value] of Object.entries(form.fields)) payload.append(name, value);
  payload.append('file', new Blob([body], { type: contentType }));
  return fetch(form.url, { method: 'POST', body: payload });
}
