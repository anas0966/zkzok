#!/usr/bin/env node
/**
 * Command line entry: `pnpm registry` writes docs/registry, `pnpm registry --check`
 * fails when it is out of date or when duplicates are found.
 * @module registry
 */
import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { collectExportedFunctions } from './collect.ts';
import { linkFunctionCalls } from './relations.ts';
import { renderRegistryFiles } from './render.ts';
import type { Registry, RegistryIssue } from './types.ts';
import { validateRegistry } from './validate.ts';
import { listSourceFiles } from './workspace.ts';

/**
 * Builds and validates the registry for a repository.
 *
 * @param repoRoot - Absolute path of the repository root.
 * @returns The registry and the issues found in it.
 * @see listSourceFiles - finds the files.
 * @see collectExportedFunctions - reads the functions.
 * @see linkFunctionCalls - links calls.
 * @see validateRegistry - finds duplicates and missing docs.
 */
export function buildRegistry(repoRoot: string): { registry: Registry; issues: RegistryIssue[] } {
  const registry = linkFunctionCalls(collectExportedFunctions(repoRoot, listSourceFiles(repoRoot)));
  return { registry, issues: validateRegistry(registry) };
}

/**
 * Writes the rendered files into the output folder and deletes generated
 * Markdown files of modules that no longer exist.
 *
 * @param outDir - Absolute path of `docs/registry`.
 * @param files - Rendered files from `renderRegistryFiles`.
 */
export function writeRegistryFiles(outDir: string, files: ReadonlyMap<string, string>): void {
  mkdirSync(outDir, { recursive: true });
  for (const name of readdirSync(outDir)) {
    if ((name.endsWith('.md') || name === 'registry.json') && !files.has(name))
      rmSync(join(outDir, name));
  }
  for (const [name, content] of files) writeFileSync(join(outDir, name), content);
}

/**
 * Compares rendered files with those on disk.
 *
 * @param outDir - Absolute path of `docs/registry`.
 * @param files - Rendered files from `renderRegistryFiles`.
 * @returns Names of files that are missing, different or stale.
 */
export function findOutdatedRegistryFiles(
  outDir: string,
  files: ReadonlyMap<string, string>,
): string[] {
  const outdated: string[] = [];
  for (const [name, content] of files) {
    const path = join(outDir, name);
    if (!existsSync(path) || readFileSync(path, 'utf8') !== content) outdated.push(name);
  }
  if (existsSync(outDir)) {
    for (const name of readdirSync(outDir)) {
      if ((name.endsWith('.md') || name === 'registry.json') && !files.has(name))
        outdated.push(name);
    }
  }
  return outdated.sort();
}

/**
 * Runs the registry command.
 *
 * @param argv - Command arguments; `--check` compares instead of writing, `--root <dir>` sets the repo root.
 * @returns Process exit code: 0 on success, 1 on issues or an outdated registry.
 * @see buildRegistry - builds and validates.
 * @see writeRegistryFiles - writes in normal mode.
 * @see findOutdatedRegistryFiles - compares in `--check` mode.
 */
export function runRegistryCli(argv: readonly string[]): number {
  const rootIndex = argv.indexOf('--root');
  const repoRoot = resolve(rootIndex >= 0 ? (argv[rootIndex + 1] ?? '.') : '.');
  const outDir = join(repoRoot, 'docs', 'registry');
  const { registry, issues } = buildRegistry(repoRoot);
  const files = renderRegistryFiles(registry);

  for (const issue of issues) console.error(`✗ [${issue.kind}] ${issue.message}`);

  if (argv.includes('--check')) {
    const outdated = findOutdatedRegistryFiles(outDir, files);
    for (const name of outdated)
      console.error(`✗ [outdated] docs/registry/${name} — run \`pnpm registry\`.`);
    if (issues.length || outdated.length) return 1;
    console.warn(`✓ Registry up to date: ${String(registry.entries.length)} functions.`);
    return 0;
  }

  writeRegistryFiles(outDir, files);
  console.warn(`✓ Wrote docs/registry: ${String(registry.entries.length)} functions.`);
  return issues.length ? 1 : 0;
}

if (process.argv[1] !== undefined && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  process.exitCode = runRegistryCli(process.argv.slice(2));
}
