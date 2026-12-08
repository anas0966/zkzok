// The authenticator-code helper against RFC 6238 (appendix B, SHA-1, last 6 digits).
import { describe, expect, it } from 'vitest';
import { generateTotpCode, readTotpSecretFromUri } from '../src/totp.ts';

// "12345678901234567890" in base32.
const RFC_SECRET = 'GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ'; // gitleaks:allow (public RFC 6238 test vector)

describe('generateTotpCode', () => {
  it.each([
    [59, '287082'],
    [1_111_111_109, '081804'],
    [1_234_567_890, '005924'],
    [2_000_000_000, '279037'],
  ])('at %i s gives %s', (seconds, code) => {
    expect(generateTotpCode(RFC_SECRET, new Date(seconds * 1000))).toBe(code);
  });

  it('ignores spaces, padding and case in the secret', () => {
    const at = new Date(59_000);
    expect(generateTotpCode('gezd gnbv gy3t qojq gezd gnbv gy3t qojq==', at)).toBe('287082');
  });

  it('refuses a secret that is not base32', () => {
    expect(() => generateTotpCode('not-base32!')).toThrow(/base32/);
  });
});

describe('readTotpSecretFromUri', () => {
  it('reads the secret and refuses a link without one', () => {
    expect(
      readTotpSecretFromUri('otpauth://totp/zkzok:a%40b.test?secret=ABC234&issuer=zkzok'),
    ).toBe('ABC234');
    expect(() => readTotpSecretFromUri('otpauth://totp/zkzok:a')).toThrow(/secret/);
  });
});
