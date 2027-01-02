import { describe, expect, it } from 'vitest';
import { readAuthErrorKind } from '../src/modules/identity/auth-errors.ts';

describe('readAuthErrorKind', () => {
  it('tells the network, limits, codes and wrong credentials apart', () => {
    expect(readAuthErrorKind(0, undefined)).toBe('network');
    expect(readAuthErrorKind(503, 'anything')).toBe('network');
    expect(readAuthErrorKind(429, 'rate_limited')).toBe('rateLimited');
    expect(readAuthErrorKind(401, 'INVALID_BACKUP_CODE')).toBe('invalidCode');
    expect(readAuthErrorKind(403, 'ACCOUNT_TEMPORARILY_LOCKED')).toBe('locked');
    expect(readAuthErrorKind(401, 'INVALID_TWO_FACTOR_COOKIE')).toBe('challengeExpired');
    // An unknown email and a wrong password read alike.
    expect(readAuthErrorKind(401, 'INVALID_EMAIL_OR_PASSWORD')).toBe('credentials');
    expect(readAuthErrorKind(401, undefined)).toBe('credentials');
    expect(readAuthErrorKind(400, 'SOMETHING_NEW')).toBe('unknown');
  });
});
