// The rules of a store's search synonyms (docs/tasks/P5-11-arabic-search.md, screen 97b):
// words compared folded, a group's words tidied and checked, and the groups a product's texts
// call for.
import { describe, expect, it } from 'vitest';
import {
  listMatchingSynonyms,
  splitSearchWords,
  parseSynonymWords,
  SYNONYM_LIMITS,
} from '../src/modules/search/index.ts';

describe('splitSearchWords', () => {
  it('folds Arabic spellings and case, drops a leading "ال", and splits on anything else', () => {
    expect(splitSearchWords('الشنطة الجلدية، Leather-Bag')).toEqual([
      'شنطه',
      'جلديه',
      'leather',
      'bag',
    ]);
    expect(splitSearchWords('أحمر إسوارة آلة')).toEqual(['احمر', 'اسواره', 'اله']);
    // A short word keeps its first letters: "الف" is a word, not "ال" and "ف".
    expect(splitSearchWords('الف')).toEqual(['الف']);
  });
});

describe('parseSynonymWords', () => {
  it('tidies spaces and drops a spelling already given', () => {
    expect(parseSynonymWords([' جاكيت ', 'Jacket', 'jacket', 'معطف  شتوي'])).toEqual([
      'جاكيت',
      'Jacket',
      'معطف شتوي',
    ]);
  });

  it('refuses fewer than two words, more than twenty, and a word with no letter', () => {
    expect(() => parseSynonymWords(['قهوة', 'قهوه'])).toThrow(/VALIDATION: words/u);
    expect(() =>
      parseSynonymWords(
        Array.from({ length: SYNONYM_LIMITS.maxWords + 1 }, (_, index) => `w${String(index)}`),
      ),
    ).toThrow(/VALIDATION/u);
    expect(() => parseSynonymWords(['ok', '...'])).toThrow(/VALIDATION/u);
    expect(() => parseSynonymWords(['ok', ''])).toThrow(/VALIDATION/u);
  });
});

describe('listMatchingSynonyms', () => {
  const groups = [
    ['جاكيت', 'jacket', 'معطف'],
    ['حذاء رياضي', 'sneakers'],
    ['شنطة', 'bag'],
  ];

  it('adds every word of a group one of whose words is in a text', () => {
    expect(listMatchingSynonyms(['الجاكيت الشتوي'], groups)).toEqual(['جاكيت', 'jacket', 'معطف']);
    expect(listMatchingSynonyms(['Nike', 'Sneakers'], groups)).toEqual(['حذاء رياضي', 'sneakers']);
    expect(listMatchingSynonyms(['شنطه يد', 'Jacket'], groups)).toEqual([
      'جاكيت',
      'jacket',
      'معطف',
      'شنطة',
      'bag',
    ]);
  });

  it('matches whole words and whole phrases only', () => {
    // "حذاء" alone is not the phrase "حذاء رياضي", and "bags" is not "bag".
    expect(listMatchingSynonyms(['حذاء جلد', 'bags'], groups)).toEqual([]);
    expect(listMatchingSynonyms(['رياضي حذاء'], groups)).toEqual([]);
    expect(listMatchingSynonyms([], groups)).toEqual([]);
    expect(listMatchingSynonyms(['جاكيت'], [])).toEqual([]);
  });
});
