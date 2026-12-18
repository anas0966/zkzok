import { describe, expect, it } from 'vitest';
import { readSafeRedirectPath } from '../src/paths.ts';

describe('readSafeRedirectPath', () => {
  it('keeps only paths on the same site', () => {
    expect(readSafeRedirectPath('/orders?page=2')).toBe('/orders?page=2');
    for (const unsafe of [
      '//evil.example',
      '/\\evil.example',
      'https://evil.example',
      42,
      undefined,
    ]) {
      expect(readSafeRedirectPath(unsafe)).toBe('/');
    }
  });
});
