/**
 * Reads releases from npm, Docker Hub and nodejs.org.
 * Run Node with `--use-env-proxy` behind an HTTPS proxy (the `deps:fresh` script does).
 * @module dependency-freshness
 */
import type { NodeRelease, RegistryReaders, Release } from './types.ts';

/**
 * Fetches a JSON document and fails with the address on a bad status.
 *
 * @param url - The address.
 * @returns The parsed body.
 * @throws Error when the response is not OK.
 */
async function fetchJson<T>(url: string): Promise<T> {
  const response = await fetch(url, { headers: { accept: 'application/json' } });
  if (!response.ok) throw new Error(`${url} answered ${String(response.status)}`);
  return (await response.json()) as T;
}

/**
 * Lists every published version of an npm package with its publish time.
 *
 * @param name - The package, e.g. `react` or `@types/node`.
 * @returns The releases; empty when the package does not exist.
 */
export async function fetchNpmReleases(name: string): Promise<Release[]> {
  const url = `https://registry.npmjs.org/${name.replace('/', '%2f')}`;
  const document = await fetchJson<{ time?: Record<string, string> }>(url).catch(() => undefined);
  return Object.entries(document?.time ?? {})
    .filter(([version]) => version !== 'created' && version !== 'modified')
    .map(([version, time]) => ({ version, publishedAt: new Date(time) }));
}

/**
 * Lists the tags of a Docker Hub image (most recently pushed first, up to 500).
 *
 * @param image - The image, e.g. `postgres` or `valkey/valkey`.
 * @returns The tag names.
 */
export async function fetchDockerTags(image: string): Promise<string[]> {
  const repository = image.includes('/') ? image : `library/${image}`;
  const tags: string[] = [];
  let url: string | null =
    `https://hub.docker.com/v2/repositories/${repository}/tags?page_size=100&ordering=last_updated`;
  for (let page = 0; url && page < 5; page += 1) {
    const body: { next: string | null; results: { name: string }[] } = await fetchJson(url);
    tags.push(...body.results.map((t) => t.name));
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
 * Builds the readers that talk to the real registries.
 *
 * @returns The registry readers.
 * @see fetchNpmReleases - npm.
 * @see fetchDockerTags - Docker Hub.
 * @see fetchNodeReleases - Node.js.
 */
export function createRegistryReaders(): RegistryReaders {
  return {
    readNpmReleases: fetchNpmReleases,
    readDockerTags: fetchDockerTags,
    readNodeReleases: fetchNodeReleases,
  };
}
