import { cpSync, mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { buildRegistry, runRegistryCli } from '../src/cli.ts';
import { normalizeTypeText, parseSeeTag } from '../src/collect.ts';
import { normalizeFunctionName } from '../src/similarity.ts';

const FIXTURE = join(import.meta.dirname, 'fixtures', 'sample-repo');

describe('buildRegistry', () => {
  const { registry, issues } = buildRegistry(FIXTURE);
  const byId = new Map(registry.entries.map((e) => [e.id, e]));

  it('collects exported function declarations and arrow functions with their module', () => {
    expect([...byId.keys()].sort()).toEqual([
      'admin.formatOrderNumber',
      'shop.createOrder',
      'shop.fetchOrder',
      'shop.formatOrderNumber',
      'shop.getOrder',
      'shop.listOrders',
    ]);
  });

  it('reads the TSDoc summary, params, returns and see tags', () => {
    const entry = byId.get('shop.createOrder');
    expect(entry?.summary).toBe('Creates an order and returns its display number.');
    expect(entry?.params).toEqual([{ name: 'id', description: 'Order id.' }]);
    expect(entry?.returns).toBe('The display number.');
    expect(entry?.see.map((s) => s.target)).toEqual(['formatOrderNumber', 'sendReceipt']);
  });

  it('links calls through imports in both directions', () => {
    expect(byId.get('shop.createOrder')?.calls).toEqual(['shop.formatOrderNumber']);
    expect(byId.get('shop.formatOrderNumber')?.calledBy).toEqual(['shop.createOrder']);
    expect(byId.get('admin.formatOrderNumber')?.calledBy).toEqual([]);
  });

  it('reports duplicates, synonyms, broken see tags and missing descriptions', () => {
    const kinds = issues.map((i) => i.kind).sort();
    expect(kinds).toEqual(['broken-see', 'duplicate-name', 'missing-summary', 'similar-name']);
    expect(issues.find((i) => i.kind === 'similar-name')?.message).toContain('fetchOrder');
    expect(issues.find((i) => i.kind === 'broken-see')?.message).toContain('sendReceipt');
    expect(issues.find((i) => i.kind === 'missing-summary')?.message).toContain('listOrders');
  });
});

describe('normalizeFunctionName', () => {
  it('maps synonymous verbs to one canonical verb', () => {
    expect(normalizeFunctionName('fetchOrderById')).toBe('get order by id');
    expect(normalizeFunctionName('loadOrderById')).toBe('get order by id');
    expect(normalizeFunctionName('removeItem')).toBe(normalizeFunctionName('deleteItem'));
    expect(normalizeFunctionName('createOrder')).not.toBe(normalizeFunctionName('updateOrder'));
  });
});

describe('parseSeeTag', () => {
  it('reads the target and reason in the supported forms', () => {
    expect(parseSeeTag('@see formatOrderNumber - formats it')).toEqual({
      target: 'formatOrderNumber',
      reason: 'formats it',
    });
    expect(parseSeeTag('@see {@link createOrder} creates it')).toEqual({
      target: 'createOrder',
      reason: 'creates it',
    });
    expect(parseSeeTag('@see getOrder')).toEqual({ target: 'getOrder', reason: '' });
  });
});

describe('runRegistryCli --check', () => {
  it('fails while the registry is missing or outdated and passes once written', () => {
    const repo = mkdtempSync(join(tmpdir(), 'registry-'));
    cpSync(
      join(FIXTURE, 'packages', 'shop', 'src', 'format.ts'),
      join(repo, 'packages', 'shop', 'src', 'format.ts'),
      {
        recursive: true,
      },
    );
    expect(runRegistryCli(['--check', '--root', repo])).toBe(1);
    expect(runRegistryCli(['--root', repo])).toBe(0);
    expect(runRegistryCli(['--check', '--root', repo])).toBe(0);
  }, 30_000); // Builds a TypeScript program twice: slow while the whole check runs in parallel.
});

describe('normalizeTypeText', () => {
  it('drops machine paths from inferred types, so every machine writes the same registry', () => {
    expect(
      normalizeTypeText(
        'import("/home/a/repo/node_modules/.pnpm/gql.tada@1.11.6_x/node_modules/gql.tada/dist/index").s[In]',
      ),
    ).toBe('import("gql.tada/dist/index").s[In]');
    expect(normalizeTypeText('import("/tmp/clone/packages/core/src/errors").ServiceError')).toBe(
      'import("src/errors").ServiceError',
    );
    expect(normalizeTypeText('Promise<string>')).toBe('Promise<string>');
  });
});
