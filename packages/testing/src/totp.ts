/**
 * Authenticator-app codes for tests (RFC 6238: HMAC-SHA1, 30-second steps, 6 digits), so
 * tests can complete two-factor sign-in the way a phone would.
 * @module testing
 */
import { createHmac } from 'node:crypto';

/** RFC 4648 base32 alphabet, used by `otpauth://` secrets. */
const BASE32_ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';

/**
 * Decodes an RFC 4648 base32 string (padding and spaces ignored, case-insensitive).
 *
 * @param text - The base32 text.
 * @returns The bytes.
 * @throws Error on a character outside the alphabet.
 */
function decodeBase32(text: string): Buffer {
  const clean = text.replaceAll(/[\s=]/g, '').toUpperCase();
  let bits = 0;
  let value = 0;
  const bytes: number[] = [];
  for (const character of clean) {
    const index = BASE32_ALPHABET.indexOf(character);
    if (index < 0) throw new Error('invalid base32 character');
    value = (value << 5) | index;
    bits += 5;
    if (bits >= 8) {
      bytes.push((value >>> (bits - 8)) & 0xff);
      bits -= 8;
    }
  }
  return Buffer.from(bytes);
}

/**
 * Reads the base32 secret out of an `otpauth://totp/…?secret=…` link.
 *
 * @param uri - The link from the two-factor setup.
 * @returns The secret.
 * @throws Error when the link has no secret.
 */
export function readTotpSecretFromUri(uri: string): string {
  const secret = new URL(uri).searchParams.get('secret');
  if (!secret) throw new Error('no secret in the otpauth link');
  return secret;
}

/**
 * Computes the code an authenticator app shows for a base32 secret.
 *
 * @param secret - Base32 secret.
 * @param at - The moment (default now); `at - 30 s` gives the previous code.
 * @returns The 6-digit code.
 * @throws Error when the secret is not base32.
 */
export function generateTotpCode(secret: string, at: Date = new Date()): string {
  const counter = Math.floor(at.getTime() / 30_000);
  const message = Buffer.alloc(8);
  message.writeBigUInt64BE(BigInt(counter));
  const digest = createHmac('sha1', decodeBase32(secret)).update(message).digest();
  const offset = (digest.at(-1) ?? 0) & 0x0f;
  const binary = digest.readUInt32BE(offset) & 0x7fffffff;
  return String(binary % 1_000_000).padStart(6, '0');
}

/**
 * A code the server accepts now and after the next step begins, other than one already used.
 * The server refuses a code twice (P1-10) and accepts one step either side, so the next
 * step's code fits: still valid if the step rolls over before it is sent (the previous step's
 * code was refused then, under load).
 *
 * @param secret - Base32 secret.
 * @param usedCode - The code already accepted for this secret.
 * @returns A 6-digit code other than `usedCode`.
 * @see generateTotpCode - computes each candidate.
 */
export function generateUnusedTotpCode(secret: string, usedCode: string): string {
  const next = generateTotpCode(secret, new Date(Date.now() + 30_000));
  return next === usedCode ? generateTotpCode(secret) : next;
}
