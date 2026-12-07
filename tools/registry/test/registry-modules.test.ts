import { cpSync, existsSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  buildRegistry,
  findOutdatedRegistryFiles,
  runRegistryCli,
  writeRegistryFiles,
} from '../src/cli.ts';
import { parseSeeTag } from '../src/collect.ts';
import { renderRegistryFiles } from '../src/render.ts';
import { resolveModuleName } from '../src/workspace.ts';

const FIXTURE = join(import.meta.dirname, 'fixtures', 'modular-repo');

describe('registry on a repo with domain modules', () => {
  const { registry, issues } = buildRegistry(FIXTURE);
  const byId = new Map(registry.entries.map((e) => [e.id, e]));

  it('assigns files under modules/<name>/ to that module and skips tests and .d.ts', () => {
    expect([...byId.keys()].sort()).toEqual([
      'admin.renderCheckoutLabel',
      'catalog.formatSku',
      'catalog.reserveStock',
      'orders.placeOrder',
    ]);
    expect(issues).toEqual([]);
  });

  it('records variables whose value is a callable from a factory, with its signature', () => {
    expect(byId.get('catalog.formatSku')?.signature).toBe('(value): string');
  });

  it('records throws, function expressions and cross-module dependencies', () => {
    expect(byId.get('catalog.reserveStock')?.throws).toEqual(['Error when the SKU is unknown.']);
    expect(byId.get('catalog.reserveStock')?.calledBy).toEqual(['orders.placeOrder']);
    expect(registry.moduleDependencies).toEqual({
      admin: ['orders'],
      catalog: [],
      orders: ['catalog'],
    });
  });

  it('renders links between modules in the index and module files', () => {
    const files = renderRegistryFiles(registry);
    expect(files.get('index.md')).toContain(
      '| [orders](orders.md) | 1 | 1 | [catalog](catalog.md) |',
    );
    const orders = files.get('orders.md') ?? '';
    expect(orders).toContain('- **Throws:** Error when stock cannot be reserved.');
    expect(orders).toContain('[`catalog.reserveStock`](catalog.md#reservestock)');
    expect(orders).toContain('- **See:** `reserveStock` — reserves the stock.');
    expect(files.get('catalog.md')).toContain('- **Calls:** —');
    expect(files.get('index.md')).toContain('| [catalog](catalog.md) | 2 | 1 |');
  });
});

describe('resolveModuleName', () => {
  it('uses the package folder outside modules/ and the module folder inside it', () => {
    expect(resolveModuleName('/r', '/r/apps/admin/src/page.tsx')).toBe('admin');
    expect(resolveModuleName('/r', '/r/packages/core/src/modules/orders/service.ts')).toBe(
      'orders',
    );
    expect(resolveModuleName('/r', '/r/packages/core/src/modules/index.ts')).toBe('core');
  });
});

describe('parseSeeTag', () => {
  it('returns undefined when no name follows @see', () => {
    expect(parseSeeTag('@see')).toBeUndefined();
    expect(parseSeeTag('@see - only a reason')).toBeUndefined();
  });
});

describe('writing and checking files', () => {
  it('removes stale module files and reports them in --check mode', () => {
    const out = mkdtempSync(join(tmpdir(), 'registry-out-'));
    const files = renderRegistryFiles(buildRegistry(FIXTURE).registry);
    writeFileSync(join(out, 'removed-module.md'), 'old');
    expect(findOutdatedRegistryFiles(out, files)).toContain('removed-module.md');
    writeRegistryFiles(out, files);
    expect(existsSync(join(out, 'removed-module.md'))).toBe(false);
    expect(findOutdatedRegistryFiles(out, files)).toEqual([]);
    expect(readFileSync(join(out, 'index.md'), 'utf8')).toContain('Code registry');
  });

  it('returns 1 in write mode when the registry has issues', () => {
    const repo = mkdtempSync(join(tmpdir(), 'registry-issues-'));
    cpSync(join(import.meta.dirname, 'fixtures', 'sample-repo'), repo, { recursive: true });
    expect(runRegistryCli(['--root', repo])).toBe(1);
  });
});
