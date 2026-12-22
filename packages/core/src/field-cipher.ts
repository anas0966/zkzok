/**
 * Field encryption (P4-03b; owner's decision, P4-03 §4): values such as a store's IBAN are
 * sealed with AES-256-GCM before they reach the database, bound to their context (the store
 * and the field), so a sealed value moved to another store or field does not open. The key
 * comes from the environment now (`FIELD_ENCRYPTION_KEY`); AWS KMS takes its place at launch
 * behind the same interface.
 * @module core
 */
import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto';
import { loadConfig } from '@zkzok/config';
import { z } from 'zod';

/** Seals and opens field values. */
export interface FieldCipher {
  /**
   * Seals a value for a context.
   *
   * @param plaintext - The value.
   * @param context - What it belongs to, e.g. `<storeId>:iban`.
   * @returns `v1.<key id>.<iv>.<tag>.<ciphertext>`, base64url parts.
   */
  encrypt(plaintext: string, context: string): Promise<string>;
  /**
   * Opens a sealed value for the same context.
   *
   * @param sealed - From `encrypt`.
   * @param context - The context it was sealed for.
   * @returns The value.
   * @throws Error when the value, the context or the key does not match.
   */
  decrypt(sealed: string, context: string): Promise<string>;
}

/** The sealed format's version: a later one (KMS envelopes) can sit beside it. */
const FORMAT = 'v1';

/**
 * Builds the cipher with a 32-byte key from the environment.
 *
 * @param key - The AES-256 key.
 * @param keyId - Its name in sealed values, for rotation.
 * @returns The cipher.
 * @throws Error when the key is not 32 bytes.
 */
export function createLocalFieldCipher(key: Buffer, keyId = 'local'): FieldCipher {
  if (key.length !== 32) throw new Error('The field encryption key must be 32 bytes.');
  return {
    encrypt(plaintext, context) {
      const iv = randomBytes(12);
      const cipher = createCipheriv('aes-256-gcm', key, iv);
      cipher.setAAD(Buffer.from(context, 'utf8'));
      const body = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()]);
      return Promise.resolve(
        [FORMAT, keyId, iv, cipher.getAuthTag(), body]
          .map((part) => (typeof part === 'string' ? part : part.toString('base64url')))
          .join('.'),
      );
    },
    decrypt(sealed, context) {
      const [format, sealedKeyId, iv, tag, body] = sealed.split('.');
      if (format !== FORMAT || sealedKeyId !== keyId || !iv || !tag || body === undefined) {
        return Promise.reject(new Error('Not a value this cipher sealed.'));
      }
      try {
        const decipher = createDecipheriv('aes-256-gcm', key, Buffer.from(iv, 'base64url'));
        decipher.setAAD(Buffer.from(context, 'utf8'));
        decipher.setAuthTag(Buffer.from(tag, 'base64url'));
        const plain = Buffer.concat([
          decipher.update(Buffer.from(body, 'base64url')),
          decipher.final(),
        ]);
        return Promise.resolve(plain.toString('utf8'));
      } catch {
        return Promise.reject(new Error('The sealed value does not open with this context.'));
      }
    },
  };
}

/** The development key's prefix (`.env.example`): refused in production. */
const DEVELOPMENT_KEY_PREFIX = 'dev-only';

/** The field encryption variables. */
const FIELD_CIPHER_ENV = z
  .object({
    NODE_ENV: z.string().default('development'),
    /** 32 bytes, base64; from the secrets manager in production. */
    FIELD_ENCRYPTION_KEY: z.string().refine((value) => Buffer.from(value, 'base64').length === 32, {
      error: 'must be 32 bytes in base64',
    }),
  })
  .refine(
    (config) =>
      config.NODE_ENV !== 'production' ||
      !Buffer.from(config.FIELD_ENCRYPTION_KEY, 'base64')
        .toString('utf8')
        .startsWith(DEVELOPMENT_KEY_PREFIX),
    { path: ['FIELD_ENCRYPTION_KEY'], error: 'the development key is not for production' },
  );

/**
 * Reads the field encryption key and builds the cipher.
 *
 * @param environment - Usually `process.env`.
 * @returns The cipher.
 * @throws ConfigError when the key is missing, not 32 bytes, or the development one in
 *   production.
 */
export function readFieldCipherConfig(
  environment: Readonly<Record<string, string | undefined>>,
): FieldCipher {
  const config = loadConfig(FIELD_CIPHER_ENV, environment);
  return createLocalFieldCipher(Buffer.from(config.FIELD_ENCRYPTION_KEY, 'base64'));
}
