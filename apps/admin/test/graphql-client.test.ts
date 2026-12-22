/**
 * The admin sends each GraphQL document as text (P4-01): the operation, then each fragment it
 * spreads (nested ones too) exactly once, with no GraphQL parser in the browser bundle.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  EARLY_GRAPHQL_ANSWER_MS,
  requestGraphql,
  startGraphqlRequestEarly,
} from '../src/graphql-client.ts';
import { parseGraphql, readGraphqlText } from '../src/graphql/tada.ts';

const NAME_FIELDS = parseGraphql(`fragment NameFields on Store { name }`);
const STORE_FIELDS = parseGraphql(`fragment StoreFields on Store { id ...NameFields }`, [
  NAME_FIELDS,
]);
const STORES = parseGraphql(`{ myStores { ...StoreFields ...NameFields } }`, [
  STORE_FIELDS,
  NAME_FIELDS,
]);

/**
 * Builds a fake `fetch` that answers every request with the given result.
 *
 * @param result - The GraphQL `data`.
 * @returns The fake.
 */
function answerGraphql(result: Record<string, unknown>) {
  // eslint-disable-next-line id-denylist -- `data` is the GraphQL response field's name.
  return vi.fn(() => Promise.resolve(Response.json({ data: result })));
}

afterEach(() => {
  vi.unstubAllGlobals();
});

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

describe('requestGraphql', () => {
  it('posts the document text', async () => {
    const fetchSpy = answerGraphql({ myStores: [] });
    vi.stubGlobal('fetch', fetchSpy);
    await requestGraphql(STORES);
    const [, init] = fetchSpy.mock.calls[0] as unknown as [string, RequestInit];
    const body = JSON.parse(init.body as string) as { query: string };
    expect(body.query).toBe(readGraphqlText(STORES));
  });
});

describe('startGraphqlRequestEarly', () => {
  it('lets the first identical request use the early answer, once', async () => {
    const fetchSpy = answerGraphql({ myStores: [] });
    vi.stubGlobal('fetch', fetchSpy);
    startGraphqlRequestEarly(STORES);
    expect(fetchSpy).toHaveBeenCalledTimes(1);
    await expect(requestGraphql(STORES)).resolves.toEqual({ myStores: [] });
    expect(fetchSpy).toHaveBeenCalledTimes(1);
    await requestGraphql(STORES);
    expect(fetchSpy).toHaveBeenCalledTimes(2);
  });

  it('asks again when the variables differ', async () => {
    const fetchSpy = answerGraphql({ store: null });
    vi.stubGlobal('fetch', fetchSpy);
    const STORE = parseGraphql(`query S($id: ID!) { store(id: $id) { id } }`);
    startGraphqlRequestEarly(STORE, { id: 'a' });
    await requestGraphql(STORE, { id: 'b' });
    expect(fetchSpy).toHaveBeenCalledTimes(2);
  });

  it('asks again once the early answer is too old', async () => {
    vi.useFakeTimers();
    try {
      const fetchSpy = answerGraphql({ myStores: [] });
      vi.stubGlobal('fetch', fetchSpy);
      startGraphqlRequestEarly(STORES);
      vi.advanceTimersByTime(EARLY_GRAPHQL_ANSWER_MS + 1);
      await requestGraphql(STORES);
      expect(fetchSpy).toHaveBeenCalledTimes(2);
    } finally {
      vi.useRealTimers();
    }
  });

  it('turns a failed early request into the same network error', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(() => Promise.reject(new TypeError('offline'))),
    );
    startGraphqlRequestEarly(STORES);
    await expect(requestGraphql(STORES)).rejects.toMatchObject({ code: 'NETWORK' });
  });
});
