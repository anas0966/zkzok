/**
 * The rules of a store's search synonyms (P5-11, screen 97b): what a group of words may hold,
 * and which groups a product's texts match, so its search document carries the group's other
 * words (the engine's own synonyms are global to the index, so each store's are expanded here).
 * Words are compared folded: Arabic spellings of one word, case, and a leading "ال" aside.
 * @module search
 */
import { z } from 'zod';
import { parseServiceInput, ServiceError } from '../../errors.ts';
import { normalizeSearchText } from '../catalog/index.ts';

/** Why a synonyms request was refused. */
export type SearchSynonymErrorCode =
  'VALIDATION' | 'NOT_FOUND' | 'FORBIDDEN' | 'ARCHIVED' | 'LIMIT_REACHED';

/** A refused synonyms request. */
export class SearchSynonymError extends ServiceError<SearchSynonymErrorCode> {}

/** How many words a group holds, how long each is, and how many groups a store has. */
export const SYNONYM_LIMITS = {
  minWords: 2,
  maxWords: 20,
  wordLength: 60,
  groupsPerStore: 500,
  /** Groups one deletion may touch. */
  perAction: 100,
} as const;

/** The Arabic article, dropped from the start of a longer word before comparing. */
const ARTICLE = 'ال';

/**
 * Splits a text into folded words: Arabic spellings of one word made one (`normalizeSearchText`),
 * lowercased, split on anything not a letter or digit, and a leading "ال" dropped from a word
 * longer than four letters ("الشنطة" and "شنطة" are one word, "الف" stays).
 *
 * @param text - The text.
 * @returns Its words, in order.
 * @see normalizeSearchText - the Arabic folding.
 */
export function splitSearchWords(text: string): string[] {
  return normalizeSearchText(text)
    .toLowerCase()
    .split(/[^\p{L}\p{N}]+/u)
    .filter(Boolean)
    .map((word) =>
      word.length > 4 && word.startsWith(ARTICLE) ? word.slice(ARTICLE.length) : word,
    );
}

/** A group's words as typed: trimmed, inner spaces made one, each a letter or digit at least. */
const SYNONYM_WORDS = z
  .array(
    z
      .string()
      .transform((word) => word.trim().replace(/\s+/gu, ' '))
      .pipe(
        z
          .string()
          .min(1)
          .max(SYNONYM_LIMITS.wordLength)
          .regex(/[\p{L}\p{N}]/u),
      ),
  )
  .max(SYNONYM_LIMITS.maxWords);

/**
 * Checks a group's words: each kept as typed (spaces tidied), a word whose folded form was
 * already given dropped, and two to twenty left.
 *
 * @param words - The words.
 * @returns The words to keep.
 * @throws SearchSynonymError `VALIDATION` (`words`).
 */
export function parseSynonymWords(words: readonly string[]): string[] {
  const parsed = parseServiceInput(
    SYNONYM_WORDS,
    words,
    () => new SearchSynonymError('VALIDATION', 'words'),
  );
  const seen = new Set<string>();
  const kept = parsed.filter((word) => {
    const key = splitSearchWords(word).join(' ');
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
  if (kept.length < SYNONYM_LIMITS.minWords) throw new SearchSynonymError('VALIDATION', 'words');
  return kept;
}

/**
 * Checks the ids of groups to delete: UUIDs, at most 100.
 *
 * @param ids - The ids.
 * @returns The ids.
 * @throws SearchSynonymError `VALIDATION` (`ids`).
 */
export function parseSynonymIds(ids: readonly string[]): string[] {
  return parseServiceInput(
    z.array(z.uuid()).min(1).max(SYNONYM_LIMITS.perAction),
    ids,
    () => new SearchSynonymError('VALIDATION', 'ids'),
  );
}

/**
 * Tells whether a run of folded words holds another run, word for word and in order.
 *
 * @param words - The text's words.
 * @param phrase - The words looked for.
 * @returns True when the phrase is in the text.
 */
function hasPhrase(words: readonly string[], phrase: readonly string[]): boolean {
  if (phrase.length === 0) return false;
  for (let start = 0; start + phrase.length <= words.length; start += 1) {
    if (phrase.every((word, offset) => words[start + offset] === word)) return true;
  }
  return false;
}

/**
 * Lists the synonyms a product's texts call for: every word of each group one of whose words
 * (or phrases) is in a text, once each.
 *
 * @param texts - The product's texts (titles, vendor, type, tags).
 * @param groups - The store's synonym groups.
 * @returns The words to add to its search document, in group order.
 * @see splitSearchWords - how words are compared.
 */
export function listMatchingSynonyms(
  texts: readonly string[],
  groups: readonly (readonly string[])[],
): string[] {
  const textWords = texts.map((text) => splitSearchWords(text));
  const added = new Set<string>();
  for (const group of groups) {
    const matched = group.some((word) => {
      const phrase = splitSearchWords(word);
      return textWords.some((words) => hasPhrase(words, phrase));
    });
    if (matched) for (const word of group) added.add(word);
  }
  return [...added];
}
