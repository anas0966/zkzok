/**
 * Builds the theme's islands (P3-05a, ADR-0021): each `themes/default/islands/<name>.ts` is
 * bundled and minified by esbuild into `public/islands/<name>.<hash>.js`, named by its
 * content so browsers may keep it for a year. `themes/default/islands.json` maps each name to
 * its file and gzipped size; it is committed (like `tokens.css`) and checked against the
 * sources, and the Worker reads it for the theme's `island` filter.
 * @module storefront
 */
import { createHash } from 'node:crypto';
import { mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { basename, join } from 'node:path';
import { gzipSync } from 'node:zlib';
import { build } from 'esbuild';

/** An island as the manifest lists it. */
interface IslandEntry {
  /** Its file under `/islands/`, e.g. `variant-picker.1a2b3c4d5e.js`. */
  readonly file: string;
  /** Its size gzipped, for the budget. */
  readonly gzipBytes: number;
}

/** Islands by name. */
export type IslandManifest = Readonly<Record<string, IslandEntry>>;

/** Every island together, gzipped: a page loads at most all of them (ADR-0021). */
export const ISLANDS_BUDGET_BYTES = 50_000;

/** A built island: its manifest entry and its code. */
interface BuiltIsland extends IslandEntry {
  readonly name: string;
  readonly code: string;
}

/**
 * Bundles each island in a theme folder, without writing anything.
 *
 * @param sourceFolder - The theme's `islands` folder.
 * @returns The islands, by name order.
 */
async function compileIslands(sourceFolder: string): Promise<BuiltIsland[]> {
  const names = readdirSync(sourceFolder)
    .filter((file) => file.endsWith('.ts'))
    .map((file) => basename(file, '.ts'))
    .sort();
  return Promise.all(
    names.map(async (name) => {
      const result = await build({
        entryPoints: [join(sourceFolder, `${name}.ts`)],
        bundle: true,
        minify: true,
        format: 'esm',
        target: 'es2022',
        legalComments: 'none',
        write: false,
      });
      const code = result.outputFiles[0]?.text ?? '';
      const hash = createHash('sha256').update(code).digest('hex').slice(0, 10);
      return { name, code, file: `${name}.${hash}.js`, gzipBytes: gzipSync(code).length };
    }),
  );
}

/**
 * Turns built islands into the manifest's text.
 *
 * @param islands - The built islands.
 * @returns `islands.json`'s content.
 */
function formatIslandManifest(islands: readonly BuiltIsland[]): string {
  const manifest = Object.fromEntries(
    islands.map(({ name, file, gzipBytes }) => [name, { file, gzipBytes }]),
  );
  return `${JSON.stringify(manifest, null, 2)}\n`;
}

/** Where a theme's islands come from and go. */
export interface IslandFolders {
  /** `themes/<theme>/islands`. */
  readonly source: string;
  /** `themes/<theme>/islands.json`. */
  readonly manifest: string;
  /** `public/islands`, served by the Worker's assets. */
  readonly output: string;
}

/**
 * Builds the islands: writes their files (the folder is emptied first, so old hashes go) and
 * the manifest when it changed.
 *
 * @param folders - Source, manifest and output.
 * @returns The manifest.
 * @see checkIslandManifest - the same build, compared instead of written.
 */
export async function buildIslands(folders: IslandFolders): Promise<IslandManifest> {
  const islands = await compileIslands(folders.source);
  rmSync(folders.output, { recursive: true, force: true });
  mkdirSync(folders.output, { recursive: true });
  for (const island of islands) writeFileSync(join(folders.output, island.file), island.code);
  const text = formatIslandManifest(islands);
  if (readExistingText(folders.manifest) !== text) writeFileSync(folders.manifest, text);
  return JSON.parse(text) as IslandManifest;
}

/**
 * Checks that the committed manifest matches the sources, and that the islands fit the budget.
 *
 * @param folders - Source and manifest (nothing is written).
 * @returns The problems; empty when all is well.
 * @see buildIslands - the build it compares with.
 */
export async function checkIslandManifest(folders: IslandFolders): Promise<string[]> {
  const islands = await compileIslands(folders.source);
  const problems: string[] = [];
  if (readExistingText(folders.manifest) !== formatIslandManifest(islands)) {
    problems.push('islands.json is out of date: run `pnpm islands`.');
  }
  const total = islands.reduce((sum, island) => sum + island.gzipBytes, 0);
  if (total > ISLANDS_BUDGET_BYTES) {
    problems.push(
      `The islands weigh ${String(total)} bytes gzipped, over the ${String(ISLANDS_BUDGET_BYTES)}-byte budget.`,
    );
  }
  return problems;
}

/**
 * Reads a file's text, or nothing when it does not exist.
 *
 * @param path - The file.
 * @returns Its text, or null.
 */
function readExistingText(path: string): string | null {
  try {
    return readFileSync(path, 'utf8');
  } catch {
    return null;
  }
}
