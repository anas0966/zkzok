#!/usr/bin/env node
/**
 * Command line entry: `pnpm tokens` writes packages/ui/src/tokens/tokens.css (and the phone
 * app's token module);
 * `pnpm tokens:check` fails when it is out of date or when a colour pair has too little contrast.
 * @module design-tokens
 */
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildColorVariables } from './build.ts';
import { checkContrastPairs, MIN_TEXT_CONTRAST } from './contrast.ts';
import { parseFigmaExport } from './figma-export.ts';
import { renderNativeTokensModule, renderTextStyleNamesModule, renderTokensCss } from './render.ts';

/** Paths inside the repository. */
export const TOKEN_PATHS = {
  export: 'packages/ui/src/tokens/figma-export.json',
  css: 'packages/ui/src/tokens/tokens.css',
  textStyles: 'packages/ui/src/tokens/text-styles.ts',
  native: 'apps/mobile/src/theme/tokens.ts',
} as const;

/**
 * Runs the design-tokens command.
 *
 * @param argv - Arguments; `--check` compares instead of writing, `--root <dir>` sets the repo root.
 * @returns Exit code: 0 on success, 1 on low contrast or an outdated stylesheet.
 * @see parseFigmaExport - reads the export.
 * @see renderTokensCss - builds the stylesheet.
 * @see renderTextStyleNamesModule - builds the text style name list.
 * @see renderNativeTokensModule - builds the phone app's tokens.
 * @see checkContrastPairs - contrast check.
 */
export function runDesignTokensCli(argv: readonly string[]): number {
  const rootIndex = argv.indexOf('--root');
  const repoRoot = resolve(rootIndex >= 0 ? (argv[rootIndex + 1] ?? '.') : '.');
  const figma = parseFigmaExport(
    JSON.parse(readFileSync(join(repoRoot, TOKEN_PATHS.export), 'utf8')),
  );
  const outputs: [path: string, content: string][] = [
    [TOKEN_PATHS.css, renderTokensCss(figma)],
    [TOKEN_PATHS.textStyles, renderTextStyleNamesModule(figma)],
    [TOKEN_PATHS.native, renderNativeTokensModule(figma)],
  ];

  const failures = checkContrastPairs(buildColorVariables(figma));
  for (const f of failures) {
    console.error(
      `✗ [contrast] ${f.theme}: ${f.text} on ${f.background} is ${String(f.ratio)}:1 (needs ${String(MIN_TEXT_CONTRAST)}:1)`,
    );
  }

  if (argv.includes('--check')) {
    const outdated = outputs.filter(([path, content]) => {
      const full = join(repoRoot, path);
      return !existsSync(full) || readFileSync(full, 'utf8') !== content;
    });
    for (const [path] of outdated) console.error(`✗ [outdated] ${path} — run \`pnpm tokens\`.`);
    if (failures.length || outdated.length) return 1;
    console.warn('✓ Design tokens up to date and every colour pair passes contrast.');
    return 0;
  }

  for (const [path, content] of outputs) {
    writeFileSync(join(repoRoot, path), content);
    console.warn(`✓ Wrote ${path}.`);
  }
  return failures.length ? 1 : 0;
}

if (process.argv[1] !== undefined && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  process.exitCode = runDesignTokensCli(process.argv.slice(2));
}
