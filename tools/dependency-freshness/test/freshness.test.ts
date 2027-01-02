import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { checkDependencyFreshness } from '../src/check.ts';
import {
  findDependencyException,
  listDirectDependencies,
  listDockerImages,
  listGitHubActions,
  readNodeVersion,
} from '../src/sources.ts';
import type {
  DependencyException,
  RegistryReaders,
  Release,
  TrackedDependency,
} from '../src/types.ts';
import {
  isStableVersion,
  selectNewestMatchingTag,
  selectNewestStableRelease,
} from '../src/versions.ts';

const REPO = join(import.meta.dirname, 'fixtures', 'sample-repo');
const NOW = new Date('2026-12-07T12:00:00Z');
const daysAgo = (days: number): Date => new Date(NOW.getTime() - days * 86_400_000);
const release = (version: string, days: number): Release => ({
  version,
  publishedAt: daysAgo(days),
});

describe('versions', () => {
  it('treats pre-releases as unstable', () => {
    expect(isStableVersion('1.2.3')).toBe(true);
    for (const v of ['1.2.3-rc.1', '7.1.0-dev.20261201.1', '1.66.0-alpha-2026-12-07', '2.0.0-beta'])
      expect(isStableVersion(v)).toBe(false);
  });

  it('picks the newest stable release older than the cooldown, by semver not by date', () => {
    const releases = [
      release('1.9.0', 40),
      release('1.10.0', 30),
      release('1.9.1', 5), // a later patch of an older line, published after 1.10.0
      release('1.11.0', 1), // too new: inside the 3-day cooldown
      release('2.0.0-rc.1', 10),
    ];
    expect(selectNewestStableRelease(releases, { now: NOW, minAgeDays: 3 })).toBe('1.10.0');
    expect(selectNewestStableRelease(releases, { now: NOW, minAgeDays: 0 })).toBe('1.11.0');
    expect(selectNewestStableRelease(releases, { now: NOW, minAgeDays: 3, range: '<1.10.0' })).toBe(
      '1.9.1',
    );
    expect(selectNewestStableRelease([], { now: NOW, minAgeDays: 3 })).toBeUndefined();
  });

  it('compares Docker tags of the same shape only', () => {
    const tags = [
      '19',
      '19.0',
      '19.0-alpine',
      '18.7-alpine',
      '19-alpine',
      'latest',
      '20beta1-alpine',
    ];
    expect(selectNewestMatchingTag('17-alpine', tags)).toBe('19-alpine');
    expect(selectNewestMatchingTag('18.7-alpine', tags)).toBe('19.0-alpine');
    expect(selectNewestMatchingTag('v8.28.0', ['v8.30.1', 'v8.30.0', 'v9.0.0-rc1', '8.31.0'])).toBe(
      'v8.30.1',
    );
    expect(selectNewestMatchingTag('latest', tags)).toBeUndefined();
  });
});

describe('sources', () => {
  it('lists exact npm dependencies of every manifest and pnpm, skipping workspace and peer ranges', () => {
    const deps = listDirectDependencies(REPO).map((d) => `${d.name}@${d.current}`);
    expect(deps).toEqual([
      'left-pad@1.3.0',
      'pnpm@10.0.0',
      'react@18.3.1',
      'react@19.0.0',
      'typescript@5.0.0',
    ]);
  });

  it('lists Docker images in compose.yaml, package.json, lefthook.yml and Dockerfiles, each pin once', () => {
    expect(listDockerImages(REPO).map((d) => `${d.name}:${d.current} ${d.source}`)).toEqual([
      'node:24-alpine packages/web/Dockerfile',
      'postgres:17-alpine compose.yaml',
      'tool/scanner:v2.0.0 lefthook.yml',
      'tool/scanner:v2.1.0 package.json',
      'valkey/valkey:9.2-alpine compose.yaml',
    ]);
  });

  it('reports each different pin of the same package', () => {
    const pins = listDirectDependencies(REPO).filter((d) => d.name === 'react');
    expect(pins.map((d) => `${d.current} ${d.source}`)).toEqual([
      '18.3.1 packages/web/package.json',
      '19.0.0 packages/web/package.json',
    ]);
  });

  it('lists pinned GitHub Actions with their tag comment, skipping local actions', () => {
    expect(listGitHubActions(REPO).map((d) => `${d.name}@${d.current} ${d.pin ?? ''}`)).toEqual([
      'actions/checkout@v6.0.0 1111111111111111111111111111111111111111',
      'actions/setup-node@v7.2.0 2222222222222222222222222222222222222222',
      'some/thing@v1 ',
      'tool/scan@v2.0.0 3333333333333333333333333333333333333333',
    ]);
  });

  it('reads the Node version from .nvmrc', () => {
    expect(readNodeVersion(REPO)?.current).toBe('26.1.0');
  });
});

const readers: RegistryReaders = {
  readNpmReleases: (name) =>
    Promise.resolve(
      (
        {
          'left-pad': [release('1.3.0', 2000)],
          pnpm: [release('10.0.0', 300), release('12.26.0', 5)],
          react: [release('19.0.0', 300), release('19.3.1', 20), release('19.4.0', 1)],
          typescript: [release('5.0.0', 900), release('5.0.4', 800), release('6.0.3', 200)],
        } as Record<string, Release[]>
      )[name] ?? [],
    ),
  readDockerTags: (image) =>
    Promise.resolve(
      (
        {
          node: ['24-alpine', '26-alpine', '27-alpine', '26.14-alpine'],
          postgres: ['17-alpine', '19-alpine', '19.0-alpine'],
          'valkey/valkey': ['9.2-alpine', '9.1-alpine'],
          'tool/scanner': ['v2.1.0', 'v2.2.0'],
        } as Record<string, string[]>
      )[image]
        ?.map((name) => ({ name, pushedAt: daysAgo(30) }))
        // valkey 9.3 was pushed an hour ago: inside the cooldown, so not required yet.
        .concat(
          image === 'valkey/valkey' ? [{ name: '9.3-alpine', pushedAt: daysAgo(0.04) }] : [],
        ) ?? [],
    ),
  readGitHubActionTags: (repository) =>
    Promise.resolve(
      (
        {
          'actions/checkout': [
            { tag: 'v6.0.0', sha: '1111111111111111111111111111111111111111' },
            { tag: 'v7.0.1', sha: 'aaaa000000000000000000000000000000000000' },
            { tag: 'v7.1.0', sha: 'bbbb000000000000000000000000000000000000' },
            { tag: 'v8.0.0-beta.1', sha: 'cccc000000000000000000000000000000000000' },
          ],
          'actions/setup-node': [
            { tag: 'v7.2.0', sha: 'ffff000000000000000000000000000000000000' },
          ],
          'tool/scan': [{ tag: 'v2.0.0', sha: '3333333333333333333333333333333333333333' }],
        } as Record<string, { tag: string; sha: string }[]>
      )[repository] ?? [],
    ),
  readGitCommitDate: (_repository, sha) =>
    Promise.resolve(sha.startsWith('bbbb') ? daysAgo(1) : daysAgo(30)),
  readNodeReleases: () =>
    Promise.resolve([
      { version: '26.1.0', publishedAt: daysAgo(200), lts: true },
      { version: '26.14.0', publishedAt: daysAgo(7), lts: true },
      { version: '27.2.0', publishedAt: daysAgo(10), lts: false },
    ]),
};

describe('checkDependencyFreshness', () => {
  it('reports everything behind its latest secure version and honours exceptions', async () => {
    const report = await checkDependencyFreshness(REPO, readers, { now: NOW, minAgeDays: 3 });
    expect(
      report.findings.map((f) => `${f.status} ${f.name} ${f.current} → ${f.latest ?? ''}`),
    ).toEqual([
      'outdated actions/checkout v6.0.0 → v7.0.1',
      'pin-mismatch actions/setup-node v7.2.0 → v7.2.0',
      'outdated node 24-alpine → 26-alpine',
      'outdated node 26.1.0 → 26.14.0',
      'outdated pnpm 10.0.0 → 12.26.0',
      'outdated postgres 17-alpine → 19-alpine',
      'outdated react 18.3.1 → 19.3.1',
      'outdated react 19.0.0 → 19.3.1',
      'unpinned some/thing v1 → ',
      'outdated tool/scanner v2.0.0 → v2.2.0',
      'outdated tool/scanner v2.1.0 → v2.2.0',
      'outdated typescript 5.0.0 → 5.0.4',
    ]);
    expect(report.checked).toBe(15);
  });

  it('applies an exception for one file only to that file, before one for every file', () => {
    const exception = (source?: string): DependencyException => ({
      name: 'react',
      range: source ? '<19.3.1' : '<20.0.0',
      reason: 'test',
      decision: 'ADR-0010',
      reviewBy: '2027-02-15',
      ...(source ? { source } : {}),
    });
    const pin = (source: string): TrackedDependency => ({
      name: 'react',
      kind: 'npm',
      current: '19.3.0',
      source,
    });
    const scoped = exception('apps/mobile/package.json');
    const everywhere = exception();
    expect(findDependencyException([scoped], pin('apps/mobile/package.json'))).toBe(scoped);
    expect(findDependencyException([scoped], pin('apps/admin/package.json'))).toBeUndefined();
    expect(findDependencyException([everywhere, scoped], pin('apps/mobile/package.json'))).toBe(
      scoped,
    );
    expect(findDependencyException([everywhere, scoped], pin('apps/admin/package.json'))).toBe(
      everywhere,
    );
  });

  it('fails an exception whose review date has passed', async () => {
    const later = new Date('2027-01-05T00:00:00Z');
    const report = await checkDependencyFreshness(REPO, readers, { now: later, minAgeDays: 3 });
    expect(report.findings).toContainEqual(
      expect.objectContaining({ name: 'typescript', status: 'exception-expired' }),
    );
  });

  it('reports a pin published inside the cooldown as too new', async () => {
    const fresh: RegistryReaders = {
      ...readers,
      readNpmReleases: (name) =>
        name === 'left-pad'
          ? Promise.resolve([release('1.2.0', 400), release('1.3.0', 1)])
          : readers.readNpmReleases(name),
    };
    const report = await checkDependencyFreshness(REPO, fresh, { now: NOW, minAgeDays: 3 });
    expect(report.findings).toContainEqual(
      expect.objectContaining({ name: 'left-pad', status: 'too-new', latest: '1.2.0' }),
    );
  });

  it('reports a dependency the registry does not know instead of passing it silently', async () => {
    const empty: RegistryReaders = { ...readers, readNpmReleases: () => Promise.resolve([]) };
    const report = await checkDependencyFreshness(REPO, empty, { now: NOW, minAgeDays: 3 });
    expect(report.findings).toContainEqual(
      expect.objectContaining({ name: 'react', status: 'unknown' }),
    );
  });
});
