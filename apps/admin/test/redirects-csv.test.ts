// The redirects file reader and the preferences form (docs/tasks/P3-06d-redirects-
// preferences.md): CSV cells with quotes, separators and headings, the import limit, and what
// a preferences save sends.
import { describe, expect, it } from 'vitest';
import {
  convertPreferencesFormToInput,
  findPreferencesProblem,
  type PreferencesForm,
} from '../src/preferences-form.ts';
import { readRedirectCsv, splitCsvRows } from '../src/redirects-csv.ts';

describe('splitCsvRows', () => {
  it('keeps quoted separators, line breaks and doubled quotes', () => {
    expect(splitCsvRows('a,"b,c"\r\n"d ""e""","f\ng"\n\n', ',')).toEqual([
      ['a', 'b,c'],
      ['d "e"', 'f\ng'],
    ]);
  });
});

describe('readRedirectCsv', () => {
  it('skips a heading, reads `;` files and counts the heading for line numbers', () => {
    expect(readRedirectCsv('\uFEFFold;new\n/a;/b\n')).toEqual({
      rows: [{ from: '/a', to: '/b' }],
      problem: null,
      lineOffset: 1,
    });
    expect(readRedirectCsv('/a\t/b')).toEqual({
      rows: [{ from: '/a', to: '/b' }],
      problem: null,
      lineOffset: 0,
    });
  });

  it('refuses an empty file and one past the limit', () => {
    expect(readRedirectCsv('from,to\n').problem).toBe('empty');
    const rows = Array.from({ length: 1001 }, (_, index) => `/a${String(index)},/b`).join('\n');
    expect(readRedirectCsv(rows).problem).toBe('tooMany');
  });
});

const saved: PreferencesForm = {
  homeTitle: { ar: 'متجر' },
  homeDescription: {},
  passwordMessage: {},
  passwordEnabled: false,
  password: '',
  shareImage: { id: 'img', url: 'http://images.test/img.webp' },
  trackers: [],
};

describe('the preferences form', () => {
  it('sends only what changed, and a password only when typed', () => {
    expect(convertPreferencesFormToInput(saved, saved)).toEqual({});
    expect(
      convertPreferencesFormToInput(saved, {
        ...saved,
        passwordEnabled: true,
        password: 'opening-day',
        shareImage: null,
      }),
    ).toEqual({ passwordEnabled: true, password: 'opening-day', shareImageId: null });
  });

  it('needs a password to turn protection on, of 8 to 100 characters', () => {
    expect(findPreferencesProblem({ ...saved, passwordEnabled: true }, false)).toBe('password');
    expect(findPreferencesProblem({ ...saved, passwordEnabled: true }, true)).toBeNull();
    expect(findPreferencesProblem({ ...saved, password: 'short' }, true)).toBe('password');
    expect(findPreferencesProblem({ ...saved, password: 'x'.repeat(101) }, true)).toBe('password');
    expect(findPreferencesProblem({ ...saved, password: 'long-enough' }, false)).toBeNull();
  });
});
