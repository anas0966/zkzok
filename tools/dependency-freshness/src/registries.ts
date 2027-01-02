/**
 * Reads releases from npm, Docker Hub, nodejs.org and GitHub (via git).
 * Run Node with `--use-env-proxy` behind an HTTPS proxy (the `deps:fresh` script does).
 * @module dependency-freshness
 */
import semver from 'semver';
import { execFile } from 'node:child_process';
import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';
import type { DockerTag, GitTag, NodeRelease, RegistryReaders, Release } from './types.ts';

/** `execFile` returning a promise of its output. */
const runCommand = promisify(execFile);

/**
 * Fetches a JSON document and fails with the address on a bad status.
 *
 * @param url - The address.
 * @param missingAsUndefined - Answer undefined instead of failing on 404.
 * @returns The parsed body, or undefined for a 404 when allowed.
 * @throws Error when the response is not OK (and not an allowed 404).
 */
async function fetchJson<T>(url: string, missingAsUndefined: true): Promise<T | undefined>;
async function fetchJson<T>(url: string, missingAsUndefined?: false): Promise<T>;
async function fetchJson<T>(url: string, missingAsUndefined = false): Promise<T | undefined> {
  const response = await fetch(url, { headers: { accept: 'application/json' } });
  if (missingAsUndefined && response.status === 404) return undefined;
  if (!response.ok) throw new Error(`${url} answered ${String(response.status)}`);
  return (await response.json()) as T;
}

/** The parts of an npm package document the check reads. */
interface NpmPackageDocument {
  readonly time?: Record<string, string>;
  readonly 'dist-tags'?: { readonly latest?: string };
  readonly versions?: Record<string, { readonly deprecated?: string }>;
}

/**
 * Lists the published releases of an npm package that count as stable for ADR-0010: not
 * deprecated (React Native's accidental 1000.0.0), and not above the `latest` tag, which is
 * where a package keeps its next major while it is in beta (Expo's `next` SDK).
 *
 * @param name - The package, e.g. `react` or `@types/node`.
 * @returns The releases; empty when the package does not exist.
 */
export async function fetchNpmReleases(name: string): Promise<Release[]> {
  const url = `https://registry.npmjs.org/${name.replace('/', '%2f')}`;
  const document = await fetchJson<NpmPackageDocument>(url).catch(() => undefined);
  const latest = document?.['dist-tags']?.latest;
  const ceiling = latest !== undefined && semver.valid(latest) ? latest : undefined;
  return Object.entries(document?.time ?? {})
    .filter(([version]) => version !== 'created' && version !== 'modified')
    .filter(([version]) => document?.versions?.[version]?.deprecated === undefined)
    .filter(([version]) => !ceiling || !semver.valid(version) || semver.lte(version, ceiling))
    .map(([version, time]) => ({ version, publishedAt: new Date(time) }));
}

/** One page of Docker Hub's tag listing. */
interface DockerTagsPage {
  readonly next: string | null;
  readonly results: readonly { name: string; tag_last_pushed?: string; last_updated?: string }[];
}

/**
 * Lists the tags of a Docker Hub image (most recently pushed first, up to 500).
 *
 * @param image - The image, e.g. `postgres` or `valkey/valkey`.
 * @returns The tags with their last push time.
 */
export async function fetchDockerTags(image: string): Promise<DockerTag[]> {
  const repository = image.includes('/') ? image : `library/${image}`;
  const tags: DockerTag[] = [];
  let url: string | null =
    `https://hub.docker.com/v2/repositories/${repository}/tags?page_size=100&ordering=last_updated`;
  for (let page = 0; url && page < 5; page += 1) {
    // An unknown image answers 404: no tags, which the check reports as `unknown`.
    const body: DockerTagsPage | undefined = await fetchJson<DockerTagsPage>(url, true);
    if (!body) return tags;
    tags.push(
      ...body.results.map((t) => ({
        name: t.name,
        pushedAt: new Date(t.tag_last_pushed ?? t.last_updated ?? 0),
      })),
    );
    url = body.next;
  }
  return tags;
}

/**
 * Lists Node.js releases from nodejs.org.
 *
 * @returns Releases with their LTS flag.
 */
export async function fetchNodeReleases(): Promise<NodeRelease[]> {
  const index = await fetchJson<{ version: string; date: string; lts: string | false }[]>(
    'https://nodejs.org/dist/index.json',
  );
  return index.map((r) => ({
    version: r.version.replace(/^v/, ''),
    publishedAt: new Date(r.date),
    lts: r.lts !== false,
  }));
}

/**
 * Lists the tags of a public GitHub repository with `git ls-remote` (no API token needed),
 * resolving annotated tags to the commit they point to.
 *
 * @param repository - `owner/repo`.
 * @returns The tags and their commit SHAs.
 */
export async function fetchGitHubActionTags(repository: string): Promise<GitTag[]> {
  const { stdout } = await runCommand('git', [
    'ls-remote',
    '--tags',
    `https://github.com/${repository}`,
  ]);
  const commits = new Map<string, string>();
  for (const line of stdout.split('\n')) {
    const [sha = '', ref = ''] = line.split('\t');
    const name = ref.replace('refs/tags/', '');
    if (!sha || !name) continue;
    // `tag^{}` is the commit an annotated tag points to; it wins over the tag object.
    if (name.endsWith('^{}')) commits.set(name.slice(0, -3), sha);
    else if (!commits.has(name)) commits.set(name, sha);
  }
  return [...commits.entries()].map(([tag, sha]) => ({ tag, sha }));
}

/** A scratch git repository for reading commit dates, created on first use. */
let scratchRepository: Promise<string> | undefined;

/** Git operations on the scratch repository, one at a time (git locks the repository). */
let gitQueue: Promise<unknown> = Promise.resolve();

/** Commit dates already read, by `repository@sha`. */
const commitDates = new Map<string, Promise<Date>>();

/**
 * Reads a commit's date by fetching that one commit (depth 1) into a scratch repository.
 * Calls are queued, since git cannot fetch into one repository in parallel, and cached.
 *
 * @param repository - `owner/repo`.
 * @param sha - The commit.
 * @returns The commit date.
 * @throws Error when the commit cannot be fetched.
 */
export function fetchGitCommitDate(repository: string, sha: string): Promise<Date> {
  const key = `${repository}@${sha}`;
  const cached = commitDates.get(key);
  if (cached) return cached;
  const result = gitQueue.then(async () => {
    scratchRepository ??= mkdtemp(join(tmpdir(), 'zkzok-deps-')).then(async (folder) => {
      await runCommand('git', ['init', '-q', folder]);
      return folder;
    });
    const folder = await scratchRepository;
    await runCommand('git', [
      '-C',
      folder,
      'fetch',
      '-q',
      // No background maintenance: it rewrites the shallow file while the next fetch reads it.
      '--no-auto-maintenance',
      '--no-auto-gc',
      '--depth=1',
      `https://github.com/${repository}`,
      sha,
    ]);
    const { stdout } = await runCommand('git', ['-C', folder, 'log', '-1', '--format=%cI', sha]);
    return new Date(stdout.trim());
  });
  gitQueue = result.catch(() => undefined);
  commitDates.set(key, result);
  return result;
}

/**
 * Builds the readers that talk to the real registries.
 *
 * @returns The registry readers.
 * @see fetchNpmReleases - npm.
 * @see fetchDockerTags - Docker Hub.
 * @see fetchNodeReleases - Node.js.
 * @see fetchGitHubActionTags - GitHub Actions tags.
 * @see fetchGitCommitDate - their dates.
 */
export function createRegistryReaders(): RegistryReaders {
  return {
    readNpmReleases: fetchNpmReleases,
    readDockerTags: fetchDockerTags,
    readNodeReleases: fetchNodeReleases,
    readGitHubActionTags: fetchGitHubActionTags,
    readGitCommitDate: fetchGitCommitDate,
  };
}
