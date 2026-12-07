// Password policy, identity emails and their catalogs (docs/tasks/P1-02-identity.md).
import { compareCatalogs } from '@zkzok/i18n';
import { describe, expect, it } from 'vitest';
import {
  IDENTITY_EMAIL_CATALOGS,
  findPasswordPolicyProblems,
  renderIdentityEmail,
} from '../src/modules/identity/index.ts';

describe('findPasswordPolicyProblems', () => {
  it.each([
    ['abcdefg1', []],
    ['short1', ['tooShort']],
    ['no digits at all', ['missingDigit']],
    ['abc', ['tooShort', 'missingDigit']],
    ['كلمةسرية٣', []],
    [`${'a'.repeat(128)}1`, ['tooLong']],
  ])('%s → %j', (password, problems) => {
    expect(findPasswordPolicyProblems(password)).toEqual(problems);
  });

  it('counts code points, not UTF-16 units', () => {
    expect(findPasswordPolicyProblems('🔑🔑🔑1')).toEqual(['tooShort']);
  });
});

describe('identity email catalogs', () => {
  it('have the same keys and arguments in Arabic and English', () => {
    expect(compareCatalogs(IDENTITY_EMAIL_CATALOGS.en, IDENTITY_EMAIL_CATALOGS.ar)).toEqual([]);
  });
});

describe('renderIdentityEmail', () => {
  it('renders the code email right-to-left in Arabic with the code left-to-right', () => {
    const email = renderIdentityEmail(
      { kind: 'verification', code: '482913', expiresInMinutes: 10 },
      'ar',
    );
    expect(email.subject).toContain('482913');
    expect(email.text).toContain('10 دقائق');
    expect(email.html).toMatch(/<html lang="ar" dir="rtl">/);
    expect(email.html).toContain('dir="ltr">482913<');
  });

  it('escapes the name and the link in HTML', () => {
    const email = renderIdentityEmail(
      {
        kind: 'passwordReset',
        name: '<img src=x onerror=alert(1)>',
        url: 'https://admin.test/reset-password?token=a"b',
        expiresInMinutes: 30,
      },
      'en',
    );
    expect(email.html).not.toContain('<img');
    expect(email.html).toContain('&lt;img');
    expect(email.html).toContain('token=a&quot;b');
    expect(email.text).toContain('30 minutes');
  });

  it('greets without a name when the name is blank', () => {
    const email = renderIdentityEmail(
      { kind: 'existingAccount', name: '  ', url: 'https://admin.test/sign-in' },
      'en',
    );
    expect(email.text.startsWith('Hello,')).toBe(true);
  });
});
