// Field encryption (docs/tasks/P4-03-sales-settings.md, owner's decision 4): AES-256-GCM
// behind an interface KMS replaces at launch; a value only decrypts under the context it was
// encrypted for (its store and field), and any change to it is refused.
import { describe, expect, it } from 'vitest';
import { createLocalFieldCipher, readFieldCipherConfig } from '../src/field-cipher.ts';

const KEY = Buffer.alloc(32, 7);
const cipher = createLocalFieldCipher(KEY);

describe('the field cipher', () => {
  it('encrypts each time differently, and decrypts under the same context', async () => {
    const first = await cipher.encrypt('JO71CBJO0000000000001234567890', 'store-a:iban');
    const second = await cipher.encrypt('JO71CBJO0000000000001234567890', 'store-a:iban');
    expect(first).not.toBe(second);
    expect(first).not.toContain('1234567890');
    expect(first.startsWith('v1.local.')).toBe(true);
    await expect(cipher.decrypt(first, 'store-a:iban')).resolves.toBe(
      'JO71CBJO0000000000001234567890',
    );
  });

  it('refuses another context, a changed value, or another key', async () => {
    const sealed = await cipher.encrypt('secret', 'store-a:iban');
    await expect(cipher.decrypt(sealed, 'store-b:iban')).rejects.toThrow();
    const parts = sealed.split('.');
    const body = Buffer.from(parts[4] ?? '', 'base64url');
    body[0] = (body[0] ?? 0) ^ 1;
    parts[4] = body.toString('base64url');
    await expect(cipher.decrypt(parts.join('.'), 'store-a:iban')).rejects.toThrow();
    await expect(
      createLocalFieldCipher(Buffer.alloc(32, 8)).decrypt(sealed, 'store-a:iban'),
    ).rejects.toThrow();
    await expect(cipher.decrypt('not a sealed value', 'store-a:iban')).rejects.toThrow();
  });
});

describe('readFieldCipherConfig', () => {
  const devKey = Buffer.from('dev-only-field-key-not-for-prod!').toString('base64');

  it('takes a 32-byte base64 key', () => {
    expect(readFieldCipherConfig({ FIELD_ENCRYPTION_KEY: KEY.toString('base64') })).toBeDefined();
    expect(() => readFieldCipherConfig({ FIELD_ENCRYPTION_KEY: 'c2hvcnQ=' })).toThrow();
    expect(() => readFieldCipherConfig({})).toThrow();
  });

  it('keeps the development key out of production', () => {
    expect(readFieldCipherConfig({ FIELD_ENCRYPTION_KEY: devKey })).toBeDefined();
    expect(() =>
      readFieldCipherConfig({ FIELD_ENCRYPTION_KEY: devKey, NODE_ENV: 'production' }),
    ).toThrow();
  });
});
