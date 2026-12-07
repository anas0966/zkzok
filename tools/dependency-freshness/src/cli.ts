#!/usr/bin/env node
/**
 * `pnpm deps:fresh`: fails when anything is behind its latest secure version (ADR-0010).
 * @module dependency-freshness
 */
import { resolve } from 'node:path';
import { checkDependencyFreshness } from './check.ts';
import { createRegistryReaders } from './registries.ts';
import type { FreshnessFinding } from './types.ts';

/** Releases younger than this are not adopted yet (supply-chain cooldown, ADR-0010). */
export const MIN_RELEASE_AGE_DAYS = 3;

/**
 * Formats one finding as a line of the report.
 *
 * @param finding - The finding.
 * @returns The line.
 */
export function formatFinding(finding: FreshnessFinding): string {
  const where = `(${finding.kind}, ${finding.source})`;
  if (finding.status === 'outdated')
    return `✗ ${finding.name} ${finding.current} → ${finding.latest ?? '?'} ${where}`;
  if (finding.status === 'too-new')
    return `✗ ${finding.name} ${finding.current} is younger than ${String(MIN_RELEASE_AGE_DAYS)} days → use ${finding.latest ?? '?'} ${where}`;
  if (finding.status === 'unpinned')
    return `✗ ${finding.name}@${finding.current} is not pinned by commit SHA ${where}`;
  if (finding.status === 'pin-mismatch')
    return `✗ ${finding.name}: the pinned SHA is not the commit of ${finding.current} ${where}`;
  if (finding.status === 'unknown')
    return `✗ ${finding.name} ${finding.current}: not found in the registry ${where}`;
  return `✗ ${finding.name}: exception expired, ${finding.detail ?? ''} ${where}`;
}

/**
 * Runs the check on a repository and prints the report.
 *
 * @param repoRoot - Repository root (default: current directory).
 * @returns The process exit code: 0 when everything is current, 1 otherwise.
 * @see checkDependencyFreshness - the check.
 */
export async function runDependencyFreshnessCli(repoRoot = process.cwd()): Promise<number> {
  const report = await checkDependencyFreshness(resolve(repoRoot), createRegistryReaders(), {
    now: new Date(),
    minAgeDays: MIN_RELEASE_AGE_DAYS,
  });
  for (const finding of report.findings) console.error(formatFinding(finding));
  if (report.findings.length > 0) {
    console.error(
      `\n${String(report.findings.length)} of ${String(report.checked)} pinned versions need attention. Upgrade them, or record a real incompatibility in dependency-exceptions.json (ADR-0010).`,
    );
    return 1;
  }
  console.warn(`✓ ${String(report.checked)} pinned versions are on their latest secure version.`);
  return 0;
}

if (import.meta.main) {
  process.exitCode = await runDependencyFreshnessCli(process.argv[2]);
}
