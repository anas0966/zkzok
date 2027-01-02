import { describe, expect, it } from 'vitest';
import { parseGraphql, readGraphqlText } from '../src/tada.ts';

const NAME_FIELDS = parseGraphql(`fragment NameFields on Store { name }`);
const STORE_FIELDS = parseGraphql(`fragment StoreFields on Store { id ...NameFields }`, [
  NAME_FIELDS,
]);
const STORES = parseGraphql(`{ myStores { ...StoreFields ...NameFields } }`, [
  STORE_FIELDS,
  NAME_FIELDS,
]);

describe('readGraphqlText', () => {
  it('joins the operation and each nested fragment once', () => {
    const text = readGraphqlText(STORES);
    expect(text.startsWith('{ myStores')).toBe(true);
    expect(text.match(/fragment NameFields/gu)).toHaveLength(1);
    expect(text.match(/fragment StoreFields/gu)).toHaveLength(1);
  });

  it('keeps a document without fragments as written', () => {
    expect(readGraphqlText(NAME_FIELDS)).toBe('fragment NameFields on Store { name }');
  });
});
