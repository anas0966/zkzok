// The CLDR reading behind the country regions (docs/tasks/P4-03-sales-settings.md, P4-03a):
// first-level subdivisions per country, a grouping region expanded into its members, ISO
// 3166-2 codes, and names in both languages (English where CLDR has no Arabic one).
import { describe, expect, it } from 'vitest';
import { buildCountryRegions, parseSubdivisionGroups, parseSubdivisionNames } from '../src/cldr.ts';

const GROUPS = `<supplementalData><subdivisionContainment>
  <subgroup type="IQ" contains="iqba iqkr"/>
  <subgroup type="iqkr" contains="iqar iqda"/>
  <subgroup type="JO" contains="joam joaq"/>
</subdivisionContainment></supplementalData>`;

const ARABIC = `<ldml><localeDisplayNames><subdivisions>
  <subdivision type="iqba" draft="provisional">بغداد</subdivision>
  <subdivision type="iqar" draft="provisional">أربيل</subdivision>
  <subdivision type="joam" draft="provisional">محافظة العاصمة</subdivision>
  <subdivision type="joaq" draft="provisional">العقبة</subdivision>
</subdivisions></localeDisplayNames></ldml>`;

const ENGLISH = `<ldml><localeDisplayNames><subdivisions>
  <subdivision type="iqba">Baghdad</subdivision>
  <subdivision type="iqar">Erbil</subdivision>
  <subdivision type="iqda">Dohuk</subdivision>
  <subdivision type="joam">Amman</subdivision>
  <subdivision type="joaq">Aqaba</subdivision>
</subdivisions></localeDisplayNames></ldml>`;

describe('the CLDR subdivisions', () => {
  it('reads groups and names', () => {
    expect(parseSubdivisionGroups(GROUPS).get('JO')).toEqual(['joam', 'joaq']);
    expect(parseSubdivisionNames(ARABIC).get('joam')).toBe('محافظة العاصمة');
  });

  it('builds ISO 3166-2 regions, expanding grouping regions, sorted by English name', () => {
    expect(
      buildCountryRegions({
        countries: ['IQ', 'JO'],
        expand: ['iqkr'],
        groups: parseSubdivisionGroups(GROUPS),
        arabic: parseSubdivisionNames(ARABIC),
        english: parseSubdivisionNames(ENGLISH),
      }),
    ).toEqual({
      IQ: [
        { code: 'IQ-BA', ar: 'بغداد', en: 'Baghdad' },
        { code: 'IQ-DA', ar: 'Dohuk', en: 'Dohuk' },
        { code: 'IQ-AR', ar: 'أربيل', en: 'Erbil' },
      ],
      JO: [
        { code: 'JO-AM', ar: 'محافظة العاصمة', en: 'Amman' },
        { code: 'JO-AQ', ar: 'العقبة', en: 'Aqaba' },
      ],
    });
  });

  it('refuses a country CLDR does not divide, or a region without an English name', () => {
    expect(() =>
      buildCountryRegions({
        countries: ['XX'],
        expand: [],
        groups: parseSubdivisionGroups(GROUPS),
        arabic: new Map(),
        english: new Map(),
      }),
    ).toThrow(/XX/u);
  });
});
