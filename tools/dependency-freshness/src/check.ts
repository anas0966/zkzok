/**
 * Compares every pinned version with its latest secure version (ADR-0010).
 * @module dependency-freshness
 */
import semver from 'semver';
import {
  listDirectDependencies,
  listDockerImages,
  listGitHubActions,
  findDependencyException,
  loadDependencyExceptions,
  readNodeVersion,
} from './sources.ts';
import type {
  FreshnessFinding,
  FreshnessOptions,
  FreshnessReport,
  RegistryReaders,
  TrackedDependency,
} from './types.ts';
import { isStableVersion, selectNewestMatchingTag, selectNewestStableRelease } from './versions.ts';

/** The official Node.js image, which must stay on an LTS line. */
const NODE_IMAGE = 'node';

/** How many registry requests run at once. */
const CONCURRENCY = 8;

/**
 * Runs an async function over items with limited concurrency, keeping the input order.
 *
 * @param items - The inputs.
 * @param work - The async work per item.
 * @returns The results in input order.
 */
async function mapWithConcurrency<T, R>(
  items: readonly T[],
  work: (item: T) => Promise<R>,
): Promise<R[]> {
  const results = new Array<R>(items.length);
  let next = 0;
  const workers = Array.from({ length: Math.min(CONCURRENCY, items.length) }, async () => {
    while (next < items.length) {
      const index = next++;
      results[index] = await work(items[index] as T);
    }
  });
  await Promise.all(workers);
  return results;
}

/**
 * Finds the newest stable tag of a GitHub Action whose commit is older than the cooldown.
 * Commit dates are read newest-first and only as far as needed.
 *
 * @param repository - `owner/repo`.
 * @param readers - Registry readers.
 * @param options - Time and cooldown.
 * @param range - Optional range from an exception.
 * @returns The tag, e.g. `v7.0.1`, or undefined when none qualifies.
 */
async function findNewestMatureActionTag(
  repository: string,
  readers: RegistryReaders,
  options: FreshnessOptions,
  range: string | undefined,
): Promise<string | undefined> {
  const cutoff = options.now.getTime() - options.minAgeDays * 86_400_000;
  const tags = (await readers.readGitHubActionTags(repository))
    .filter(({ tag }) => isStableVersion(tag.replace(/^v/, '')))
    .filter(({ tag }) => !range || semver.satisfies(tag.replace(/^v/, ''), range))
    .sort((a, b) => semver.rcompare(a.tag.replace(/^v/, ''), b.tag.replace(/^v/, '')));
  for (const { tag, sha } of tags) {
    const committed = await readers.readGitCommitDate(repository, sha);
    if (committed.getTime() <= cutoff) return tag;
  }
  return undefined;
}

/**
 * Checks that an Action's pinned SHA is the commit of the tag its comment names.
 *
 * @param dependency - The pinned Action (with `pin`).
 * @param readers - Registry readers.
 * @returns True when the pin and the tag agree.
 */
async function isActionPinConsistent(
  dependency: TrackedDependency,
  readers: RegistryReaders,
): Promise<boolean> {
  const tags = await readers.readGitHubActionTags(dependency.name);
  return tags.some(({ tag, sha }) => tag === dependency.current && sha === dependency.pin);
}

/**
 * Finds the latest secure version of one pinned dependency.
 *
 * @param dependency - The pinned dependency.
 * @param readers - Registry readers.
 * @param options - Time and cooldown.
 * @param range - Optional range from an exception.
 * @returns The latest secure version or tag, or undefined when the registry has none.
 * @see selectNewestStableRelease - npm and Node.
 * @see selectNewestMatchingTag - Docker.
 */
async function findLatestSecureVersion(
  dependency: TrackedDependency,
  readers: RegistryReaders,
  options: FreshnessOptions,
  range: string | undefined,
): Promise<string | undefined> {
  const selection = { ...options, ...(range ? { range } : {}) };
  if (dependency.kind === 'npm') {
    return selectNewestStableRelease(await readers.readNpmReleases(dependency.name), selection);
  }
  if (dependency.kind === 'action') {
    return findNewestMatureActionTag(dependency.name, readers, options, range);
  }
  if (dependency.kind === 'node') {
    const lts = (await readers.readNodeReleases()).filter((r) => r.lts);
    return selectNewestStableRelease(lts, selection);
  }
  // A newer Docker tag counts once its last push is older than the cooldown. Rebuilds move
  // that date, which can only delay an upgrade, never rush one; the pinned tag itself is
  // never called too new for the same reason.
  const cutoff = options.now.getTime() - options.minAgeDays * 86_400_000;
  let tags = (await readers.readDockerTags(dependency.name))
    .filter((tag) => tag.name === dependency.current || tag.pushedAt.getTime() <= cutoff)
    .map((tag) => tag.name);
  if (dependency.name === NODE_IMAGE) {
    // The Node image follows Node LTS lines only (ADR-0009), like `.nvmrc`.
    const ltsMajors = new Set(
      (await readers.readNodeReleases())
        .filter((r) => r.lts)
        .map((r) => String(semver.major(r.version))),
    );
    tags = tags.filter((tag) => ltsMajors.has(/^v?(\d+)/.exec(tag)?.[1] ?? ''));
  }
  return selectNewestMatchingTag(dependency.current, tags);
}

/**
 * Compares the pinned version with the latest secure one.
 *
 * @param dependency - The pinned dependency.
 * @param latest - The latest secure version or tag.
 * @returns `outdated` when behind, `too-new` when ahead (inside the cooldown), or undefined
 *   when equal. Docker tags are only compared for equality.
 */
function compareWithLatest(
  dependency: TrackedDependency,
  latest: string,
): 'outdated' | 'too-new' | undefined {
  if (dependency.current === latest) return undefined;
  if (dependency.kind === 'docker') return 'outdated';
  return semver.lt(dependency.current, latest) ? 'outdated' : 'too-new';
}

/**
 * Checks npm packages, pnpm, Node, Docker images and GitHub Actions against their latest
 * secure versions,
 * applying `dependency-exceptions.json`. An exception narrows the target to its range and
 * fails once its review date has passed.
 *
 * @param repoRoot - Absolute repository root.
 * @param readers - Registry readers (real or fake).
 * @param options - Time and cooldown.
 * @returns Findings sorted by name, version and status, and how many versions were checked.
 * @see listDirectDependencies - npm and pnpm.
 * @see listDockerImages - Docker.
 * @see readNodeVersion - Node.
 * @see listGitHubActions - GitHub Actions.
 * @see loadDependencyExceptions - exceptions.
 * @see findDependencyException - the one for each pin.
 */
export async function checkDependencyFreshness(
  repoRoot: string,
  readers: RegistryReaders,
  options: FreshnessOptions,
): Promise<FreshnessReport> {
  const node = readNodeVersion(repoRoot);
  const tracked = [
    ...listDirectDependencies(repoRoot),
    ...listDockerImages(repoRoot),
    ...listGitHubActions(repoRoot),
    ...(node ? [node] : []),
  ];
  const exceptions = loadDependencyExceptions(repoRoot);
  const results = await mapWithConcurrency(
    tracked,
    async (dependency): Promise<FreshnessFinding[]> => {
      const exception = findDependencyException(exceptions, dependency);
      const base = {
        name: dependency.name,
        kind: dependency.kind,
        current: dependency.current,
        source: dependency.source,
      };
      const findings: FreshnessFinding[] = [];
      if (exception && new Date(exception.reviewBy).getTime() < options.now.getTime()) {
        findings.push({
          ...base,
          status: 'exception-expired',
          detail: `review was due ${exception.reviewBy}: ${exception.reason} (${exception.decision})`,
        });
      }
      if (dependency.kind === 'action') {
        if (dependency.pin === undefined)
          return [...findings, { ...base, status: 'unpinned' as const }];
        if (!(await isActionPinConsistent(dependency, readers))) {
          return [
            ...findings,
            { ...base, status: 'pin-mismatch' as const, latest: dependency.current },
          ];
        }
      }
      const latest = await findLatestSecureVersion(dependency, readers, options, exception?.range);
      if (latest === undefined) findings.push({ ...base, status: 'unknown' });
      else {
        const status = compareWithLatest(dependency, latest);
        if (status) findings.push({ ...base, status, latest });
      }
      return findings;
    },
  );
  return {
    findings: results
      .flat()
      .sort(
        (a, b) =>
          a.name.localeCompare(b.name) ||
          a.current.localeCompare(b.current) ||
          a.status.localeCompare(b.status),
      ),
    checked: tracked.length,
  };
}
