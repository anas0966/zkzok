// Pure media rules (docs/tasks/P2-03-media.md): types from bytes, and signed image links.
import { createHmac } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { createImgproxyUrlBuilder, detectImageType } from '../src/modules/media/index.ts';

// The first bytes of a file, from text and byte values.
const startWith = (...parts: (string | number[])[]) =>
  new Uint8Array(
    parts.flatMap((part) => (typeof part === 'string' ? [...Buffer.from(part)] : part)),
  );

describe('telling an image from its bytes', () => {
  it.each([
    ['image/jpeg', startWith([0xff, 0xd8, 0xff, 0xe0])],
    ['image/png', startWith([0x89], 'PNG', [0x0d, 0x0a, 0x1a, 0x0a])],
    ['image/gif', startWith('GIF89a')],
    ['image/gif', startWith('GIF87a')],
    ['image/webp', startWith('RIFF', [0, 0, 0, 0], 'WEBPVP8 ')],
    ['image/avif', startWith([0, 0, 0, 0x1c], 'ftypavif')],
    ['image/avif', startWith([0, 0, 0, 0x1c], 'ftypavis')],
  ])('recognises %s', (type, bytes) => {
    expect(detectImageType(bytes)).toBe(type);
  });

  it.each([
    ['SVG', startWith('<svg xmlns="http://www.w3.org/2000/svg">')],
    ['SVG with XML prolog', startWith('<?xml version="1.0"?><svg>')],
    ['HTML', startWith('<!doctype html><script>')],
    ['PDF', startWith('%PDF-1.7')],
    ['HEIC', startWith([0, 0, 0, 0x18], 'ftypheic')],
    ['empty', new Uint8Array()],
    ['truncated PNG', startWith([0x89], 'PN')],
  ])('refuses %s', (_name, bytes) => {
    expect(detectImageType(bytes)).toBeNull();
  });
});

describe('signed image links (imgproxy)', () => {
  const key = Buffer.from('test-key').toString('hex');
  const salt = Buffer.from('test-salt').toString('hex');
  const builder = createImgproxyUrlBuilder({
    baseUrl: 'http://img.test/',
    key,
    salt,
    bucket: 'media',
  });

  it('signs the resize path with HMAC-SHA256 of the salt and path', () => {
    const url = builder.buildImageUrl('stores/s1/media/m1', { width: 512, format: 'webp' });
    const source = Buffer.from('s3://media/stores/s1/media/m1').toString('base64url');
    const path = `/rs:fit:512:0:0/${source}.webp`;
    const signature = createHmac('sha256', Buffer.from(key, 'hex'))
      .update(Buffer.from(salt, 'hex'))
      .update(path)
      .digest('base64url');
    expect(url).toBe(`http://img.test/${signature}${path}`);
    expect(builder.buildImageUrl('k', { width: 64, format: 'original' })).toMatch(
      /\/rs:fit:64:0:0\/[\w-]+$/u,
    );
  });

  it('refuses widths that are not offered', () => {
    expect(() => builder.buildImageUrl('k', { width: 333 as 512, format: 'avif' })).toThrow(/333/u);
  });
});
