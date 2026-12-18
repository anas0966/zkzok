// Theme preview tokens (docs/decisions/0022-theme-preview-tokens.md): signed for one store,
// short-lived, and refused when altered, expired, malformed or for another store.
import { describe, expect, it } from 'vitest';
import {
  createThemePreviewToken,
  createThemePreviewKey,
  verifyThemePreviewToken,
} from '../src/modules/online-store/preview.ts';

const STORE = '01a28069-8da3-74ed-bb1d-28ca6d8faf66';
const OTHER = '01a28069-8da3-74ed-bb1d-28ca6d8faf67';
const key = createThemePreviewKey('test-only-secret-with-at-least-32-characters');
const now = new Date('2026-12-18T10:00:00Z');

describe('theme preview tokens', () => {
  it('opens the store it was signed for, until it expires', () => {
    const { token, expiresAt } = createThemePreviewToken(key, STORE, now);
    expect(expiresAt).toEqual(new Date('2026-12-18T10:30:00Z'));
    expect(token).toMatch(/^v1\.[\w-]+\.\d+\.[\w-]+$/u);
    expect(verifyThemePreviewToken(key, token, STORE, now)).toBe(true);
    expect(verifyThemePreviewToken(key, token, STORE, new Date('2026-12-18T10:29:59Z'))).toBe(true);
    expect(verifyThemePreviewToken(key, token, STORE, new Date('2026-12-18T10:30:01Z'))).toBe(
      false,
    );
  });

  it('refuses another store, another key, an altered or malformed token', () => {
    const { token } = createThemePreviewToken(key, STORE, now);
    expect(verifyThemePreviewToken(key, token, OTHER, now)).toBe(false);
    expect(verifyThemePreviewToken(createThemePreviewKey('x'.repeat(40)), token, STORE, now)).toBe(
      false,
    );
    const [version, store, expires, signature = ''] = token.split('.');
    const later = String(Number(expires) + 3_600);
    expect(
      verifyThemePreviewToken(key, [version, store, later, signature].join('.'), STORE, now),
    ).toBe(false);
    const flipped = `${signature.slice(0, -1)}${signature.endsWith('A') ? 'B' : 'A'}`;
    expect(
      verifyThemePreviewToken(key, [version, store, expires, flipped].join('.'), STORE, now),
    ).toBe(false);
    for (const malformed of ['', 'v1', 'v2.a.b.c', `${token}.x`, 'v1..1.', '😀'.repeat(200)]) {
      expect(verifyThemePreviewToken(key, malformed, STORE, now)).toBe(false);
    }
  });
});
