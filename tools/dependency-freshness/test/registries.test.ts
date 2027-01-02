import { afterEach, describe, expect, it, vi } from 'vitest';
import { formatFinding } from '../src/cli.ts';
import { fetchDockerTags, fetchNodeReleases, fetchNpmReleases } from '../src/registries.ts';

// Answers each URL from a table, like the registries would.
function stubFetch(answers: Record<string, unknown>): string[] {
  const asked: string[] = [];
  vi.stubGlobal('fetch', (url: string) => {
    asked.push(url);
    const body = answers[url];
    return Promise.resolve(
      body === undefined
        ? new Response('not found', { status: 404 })
        : new Response(JSON.stringify(body), { status: 200 }),
    );
  });
  return asked;
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('registry readers', () => {
  it('reads npm releases with their dates, escaping scoped names, and none for a missing package', async () => {
    const asked = stubFetch({
      'https://registry.npmjs.org/@types%2fnode': {
        time: { created: '2016-01-01', modified: '2026-12-01', '26.6.11': '2026-11-20T00:00:00Z' },
      },
    });
    expect(await fetchNpmReleases('@types/node')).toEqual([
      { version: '26.6.11', publishedAt: new Date('2026-11-20T00:00:00Z') },
    ]);
    expect(await fetchNpmReleases('no-such-package')).toEqual([]);
    expect(asked[0]).toBe('https://registry.npmjs.org/@types%2fnode');
  });

  it('leaves out deprecated releases and those above the latest tag (a beta channel)', async () => {
    stubFetch({
      'https://registry.npmjs.org/react-native': {
        'dist-tags': { latest: '0.89.1', next: '0.90.0' },
        versions: { '1000.0.0': { deprecated: 'published by accident' }, '0.89.1': {} },
        time: {
          '0.89.1': '2026-12-15T00:00:00Z',
          '0.90.0': '2026-12-20T00:00:00Z',
          '1000.0.0': '2026-12-01T00:00:00Z',
        },
      },
    });
    expect((await fetchNpmReleases('react-native')).map((release) => release.version)).toEqual([
      '0.89.1',
    ]);
  });

  it('follows Docker Hub pages and adds library/ to official images', async () => {
    const first =
      'https://hub.docker.com/v2/repositories/library/postgres/tags?page_size=100&ordering=last_updated';
    stubFetch({
      [first]: {
        next: 'https://hub.docker.com/page2',
        results: [{ name: '19-alpine', tag_last_pushed: '2026-11-23T16:08:34Z' }],
      },
      'https://hub.docker.com/page2': {
        next: null,
        results: [{ name: '18-alpine', last_updated: '2026-11-21T16:08:09Z' }],
      },
    });
    expect(await fetchDockerTags('postgres')).toEqual([
      { name: '19-alpine', pushedAt: new Date('2026-11-23T16:08:34Z') },
      { name: '18-alpine', pushedAt: new Date('2026-11-21T16:08:09Z') },
    ]);
  });

  it('returns no tags for an image the registry does not know', async () => {
    stubFetch({});
    expect(await fetchDockerTags('nobody/nothing')).toEqual([]);
  });

  it('reads Node releases and their LTS flag', async () => {
    stubFetch({
      'https://nodejs.org/dist/index.json': [
        { version: 'v27.1.0', date: '2026-11-30', lts: false },
        { version: 'v26.14.0', date: '2026-11-30', lts: 'Lithium' },
      ],
    });
    expect(await fetchNodeReleases()).toEqual([
      { version: '27.1.0', publishedAt: new Date('2026-11-30'), lts: false },
      { version: '26.14.0', publishedAt: new Date('2026-11-30'), lts: true },
    ]);
  });

  it('fails loudly when a registry answers with an error', async () => {
    stubFetch({});
    await expect(fetchNodeReleases()).rejects.toThrow(/nodejs.org.*404/);
  });
});

describe('formatFinding', () => {
  const base = {
    name: 'radix-ui',
    kind: 'npm',
    current: '1.8.3',
    source: 'packages/ui/package.json',
  } as const;

  it('explains each status in one line', () => {
    expect(formatFinding({ ...base, status: 'outdated', latest: '1.9.0' })).toBe(
      '✗ radix-ui 1.8.3 → 1.9.0 (npm, packages/ui/package.json)',
    );
    expect(formatFinding({ ...base, status: 'too-new', latest: '1.8.1' })).toContain(
      'younger than 3 days → use 1.8.1',
    );
    expect(formatFinding({ ...base, status: 'unknown' })).toContain('not found in the registry');
    expect(
      formatFinding({ ...base, status: 'exception-expired', detail: 'review was due 2027-01-07' }),
    ).toContain('exception expired, review was due 2027-01-07');
  });
});
