/**
 * Finds every version the repository pins: npm packages, pnpm, Node and Docker images.
 * @module dependency-freshness
 */
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import { listWorkspacePackageFolders } from '@zkzok/registry/workspace';
import semver from 'semver';
import { parse as parseYaml } from 'yaml';
import type { DependencyException, TrackedDependency } from './types.ts';

/** Dependency fields whose versions we pin (peer ranges are a contract, not a pin). */
const PINNED_FIELDS = ['dependencies', 'devDependencies', 'optionalDependencies'] as const;

/** `FROM image:tag` in a Dockerfile (an optional `--platform` first). */
const DOCKERFILE_FROM = /^FROM\s+(?:--platform=\S+\s+)?([a-z0-9][a-z0-9._/-]*):([A-Za-z0-9._-]+)/gm;

/** Images this repository builds itself (e.g. `zkzok-api`), which no registry versions. */
const OWN_IMAGE = /^zkzok(-|$)/;

/** Files whose `docker run` commands pin images. */
const DOCKER_COMMAND_FILES = ['package.json', 'lefthook.yml'] as const;

/** `docker run … image:tag` in a command. */
const DOCKER_RUN_IMAGE = /docker run\b[^&|;]*?\s([a-z0-9][a-z0-9._/-]*):([A-Za-z0-9._-]+)(?=\s)/g;

/** The parts of package.json this tool reads. */
interface PackageManifest {
  readonly packageManager?: string;
  readonly dependencies?: Readonly<Record<string, string>>;
  readonly devDependencies?: Readonly<Record<string, string>>;
  readonly optionalDependencies?: Readonly<Record<string, string>>;
}

/**
 * Reads a JSON file.
 *
 * @param path - Absolute path.
 * @returns The parsed value, to be checked or typed by the caller.
 */
function readJsonFile(path: string): unknown {
  return JSON.parse(readFileSync(path, 'utf8'));
}

/**
 * Lists the root and workspace package manifests that exist.
 *
 * @param repoRoot - Absolute repository root.
 * @returns Absolute paths of `package.json` files.
 * @see listWorkspacePackageFolders - the shared workspace definition.
 */
function listManifestPaths(repoRoot: string): string[] {
  return [repoRoot, ...listWorkspacePackageFolders(repoRoot)]
    .map((folder) => join(folder, 'package.json'))
    .filter((path) => existsSync(path));
}

/**
 * Lists every pinned npm dependency of the root and workspace packages, plus pnpm from
 * `packageManager`. Workspace links and non-version specs are skipped; a range counts as
 * its lowest version. Each name and version appears once, sorted by name then version.
 *
 * @param repoRoot - Absolute repository root.
 * @returns The npm dependencies.
 */
export function listDirectDependencies(repoRoot: string): TrackedDependency[] {
  const found = new Map<string, TrackedDependency>();
  for (const path of listManifestPaths(repoRoot)) {
    const manifest = readJsonFile(path) as PackageManifest;
    const source = relative(repoRoot, path) || 'package.json';
    const entries = PINNED_FIELDS.flatMap((field) => Object.entries(manifest[field] ?? {}));
    if (manifest.packageManager) {
      const [name = '', version = ''] = manifest.packageManager.split('+')[0]?.split('@') ?? [];
      entries.push([name, version]);
    }
    for (const [name, spec] of entries) {
      const version = semver.validRange(spec) ? semver.minVersion(spec)?.version : undefined;
      // Keyed by name and version: the same package pinned differently in two packages is
      // reported twice instead of hiding the second pin.
      const key = `${name}@${version ?? ''}`;
      if (version && !found.has(key)) {
        found.set(key, { name, kind: 'npm', current: version, source });
      }
    }
  }
  return [...found.values()].sort(
    (a, b) => a.name.localeCompare(b.name) || a.current.localeCompare(b.current),
  );
}

/**
 * Lists the Docker images pinned in `compose.yaml`, in `docker run` commands of the root
 * `package.json`, `lefthook.yml` and the workflows, and in the `FROM` lines of every package's `Dockerfile`, sorted by name then tag. Each image and tag
 * appears once.
 *
 * @param repoRoot - Absolute repository root.
 * @returns The images with their tags.
 */
export function listDockerImages(repoRoot: string): TrackedDependency[] {
  const images = new Map<string, TrackedDependency>();
  const add = (reference: string, source: string): void => {
    const at = reference.lastIndexOf(':');
    if (at <= 0) return;
    const name = reference.slice(0, at);
    if (OWN_IMAGE.test(name)) return; // built by this repository, not pulled from a registry
    if (!images.has(reference)) {
      images.set(reference, { name, kind: 'docker', current: reference.slice(at + 1), source });
    }
  };
  const composePath = join(repoRoot, 'compose.yaml');
  if (existsSync(composePath)) {
    const compose = parseYaml(readFileSync(composePath, 'utf8')) as {
      services?: Record<string, { image?: string }>;
    };
    for (const service of Object.values(compose.services ?? {})) {
      if (service.image) add(service.image, 'compose.yaml');
    }
  }
  const workflows = listYamlFiles(join(repoRoot, '.github', 'workflows')).map((path) =>
    relative(repoRoot, path),
  );
  for (const file of [...DOCKER_COMMAND_FILES, ...workflows]) {
    const path = join(repoRoot, file);
    if (!existsSync(path)) continue;
    for (const match of readFileSync(path, 'utf8').matchAll(DOCKER_RUN_IMAGE)) {
      add(`${match[1] ?? ''}:${match[2] ?? ''}`, file);
    }
  }
  for (const folder of [repoRoot, ...listWorkspacePackageFolders(repoRoot)]) {
    const path = join(folder, 'Dockerfile');
    if (!existsSync(path)) continue;
    for (const match of readFileSync(path, 'utf8').matchAll(DOCKERFILE_FROM)) {
      add(`${match[1] ?? ''}:${match[2] ?? ''}`, relative(repoRoot, path));
    }
  }
  return [...images.values()].sort(
    (a, b) => a.name.localeCompare(b.name) || a.current.localeCompare(b.current),
  );
}

/**
 * Reads the Node version pinned in `.nvmrc`.
 *
 * @param repoRoot - Absolute repository root.
 * @returns The Node dependency, or undefined without `.nvmrc`.
 */
export function readNodeVersion(repoRoot: string): TrackedDependency | undefined {
  const path = join(repoRoot, '.nvmrc');
  if (!existsSync(path)) return undefined;
  const current = readFileSync(path, 'utf8').trim().replace(/^v/, '');
  return { name: 'node', kind: 'node', current, source: '.nvmrc' };
}

/**
 * Reads `dependency-exceptions.json` (an array); none when the file is absent.
 *
 * @param repoRoot - Absolute repository root.
 * @returns The exceptions, in the file's order.
 * @throws Error when the file is not an array of complete exceptions.
 * @see findDependencyException - picks the one for a pin.
 */
export function loadDependencyExceptions(repoRoot: string): readonly DependencyException[] {
  const path = join(repoRoot, 'dependency-exceptions.json');
  if (!existsSync(path)) return [];
  const list = readJsonFile(path);
  const fields = ['name', 'range', 'reason', 'decision', 'reviewBy'] as const;
  if (
    !Array.isArray(list) ||
    !list.every(
      (item): item is DependencyException =>
        typeof item === 'object' &&
        item !== null &&
        fields.every((f) => typeof (item as Record<string, unknown>)[f] === 'string') &&
        ['string', 'undefined'].includes(typeof (item as Record<string, unknown>)['source']),
    )
  ) {
    throw new Error(`dependency-exceptions.json must be an array of { ${fields.join(', ')} }.`);
  }
  return list;
}

/**
 * Finds the exception for one pin: the one for its own file first, then one for every file.
 *
 * @param exceptions - All exceptions.
 * @param dependency - The pin.
 * @returns The exception, or undefined when none covers it.
 */
export function findDependencyException(
  exceptions: readonly DependencyException[],
  dependency: TrackedDependency,
): DependencyException | undefined {
  const named = exceptions.filter((exception) => exception.name === dependency.name);
  return (
    named.find((exception) => exception.source === dependency.source) ??
    named.find((exception) => exception.source === undefined)
  );
}

/** `uses: owner/repo[/path]@ref # tag` in a workflow or action file. */
const ACTION_USE =
  /uses:\s*['"]?([\w.-]+\/[\w.-]+)(?:\/[^@\s'"]*)?@([\w.-]+)['"]?(?:\s*#\s*(v?\d+(?:\.\d+){0,2}))?/g;

/** 40-character commit SHA. */
const COMMIT_SHA = /^[0-9a-f]{40}$/;

/**
 * Lists the YAML files of a folder, or none when it does not exist.
 *
 * @param folder - Absolute folder.
 * @returns Absolute paths of `.yml`/`.yaml` files, sorted.
 */
function listYamlFiles(folder: string): string[] {
  if (!existsSync(folder)) return [];
  return readdirSync(folder)
    .filter((name) => /\.ya?ml$/.test(name))
    .sort()
    .map((name) => join(folder, name));
}

/**
 * Lists the GitHub Actions used by the workflows (`.github/workflows/*.yml`) and local
 * actions (`.github/actions/<name>/action.yml`). Local (`./…`) and `docker://` uses are
 * skipped. A use pinned by SHA carries the tag from its `# vX.Y.Z` comment; one pinned by tag
 * has no `pin`, which the check reports. Sorted by name, each name and version once.
 *
 * @param repoRoot - Absolute repository root.
 * @returns The actions, as `owner/repo` with the version and pin.
 */
export function listGitHubActions(repoRoot: string): TrackedDependency[] {
  const actionsFolder = join(repoRoot, '.github', 'actions');
  const files = [
    ...listYamlFiles(join(repoRoot, '.github', 'workflows')),
    ...(existsSync(actionsFolder)
      ? readdirSync(actionsFolder)
          .sort()
          .flatMap((name) => listYamlFiles(join(actionsFolder, name)))
      : []),
  ];
  const found = new Map<string, TrackedDependency>();
  for (const file of files) {
    for (const [, name = '', ref = '', comment] of readFileSync(file, 'utf8').matchAll(
      ACTION_USE,
    )) {
      const pinned = COMMIT_SHA.test(ref);
      const current = pinned ? (comment ?? '?') : ref;
      const key = `${name}@${current}@${pinned ? ref : ''}`;
      if (found.has(key)) continue;
      found.set(key, {
        name,
        kind: 'action',
        current,
        source: relative(repoRoot, file),
        ...(pinned ? { pin: ref } : {}),
      });
    }
  }
  return [...found.values()].sort(
    (a, b) => a.name.localeCompare(b.name) || a.current.localeCompare(b.current),
  );
}
