/**
 * Picks the latest secure version among releases or tags (pure functions).
 * @module dependency-freshness
 */
import semver from 'semver';
import type { Release } from './types.ts';

/** Milliseconds in a day. */
const DAY_MS = 86_400_000;

/**
 * Tells whether a version is a stable release (no `-rc`, `-beta`, `-dev`…).
 *
 * @param version - A semver version.
 * @returns True for a valid version without a pre-release part.
 */
export function isStableVersion(version: string): boolean {
  return semver.valid(version) !== null && semver.prerelease(version) === null;
}

/** Options of `selectNewestStableRelease`. */
export interface ReleaseSelection {
  /** The current time. */
  readonly now: Date;
  /** Ignore releases younger than this many days. */
  readonly minAgeDays: number;
  /** Optional semver range the result must satisfy (from an exception). */
  readonly range?: string;
}

/**
 * Picks the highest stable version (by semver, not by date) published at least
 * `minAgeDays` ago and inside the optional range.
 *
 * @param releases - Published releases.
 * @param selection - Time, cooldown and range.
 * @returns The version, or undefined when none qualifies.
 * @see isStableVersion - filters pre-releases.
 */
export function selectNewestStableRelease(
  releases: readonly Release[],
  selection: ReleaseSelection,
): string | undefined {
  const cutoff = selection.now.getTime() - selection.minAgeDays * DAY_MS;
  const candidates = releases
    .filter((r) => isStableVersion(r.version) && r.publishedAt.getTime() <= cutoff)
    .map((r) => r.version)
    .filter((v) => !selection.range || semver.satisfies(v, selection.range));
  return semver.rsort(candidates)[0];
}

/**
 * Compares two lists of version numbers part by part (`[19, 0]` > `[18, 7]`).
 *
 * @param a - First version parts.
 * @param b - Second version parts, same length.
 * @returns Positive when `a` is newer, negative when older, 0 when equal.
 */
function compareVersionParts(a: readonly number[], b: readonly number[]): number {
  for (const [i, value] of a.entries()) {
    const difference = value - (b[i] ?? 0);
    if (difference !== 0) return difference;
  }
  return 0;
}

/** The parts of a Docker tag: optional `v`, numbers, and a suffix such as `-alpine`. */
const TAG_SHAPE = /^(v?)(\d+(?:\.\d+){0,2})(-[a-z][a-z0-9.-]*)?$/;

/**
 * Picks the newest Docker tag with the same shape as the current one: same `v` prefix,
 * same number of version parts (major, major.minor or full) and same suffix.
 *
 * @param current - The pinned tag, e.g. `9.2-alpine`.
 * @param tags - All tags of the image.
 * @returns The newest matching tag, or undefined when the current tag has no version shape.
 */
export function selectNewestMatchingTag(
  current: string,
  tags: readonly string[],
): string | undefined {
  const shape = TAG_SHAPE.exec(current);
  if (!shape) return undefined;
  const [, prefix = '', numbers = '', suffix = ''] = shape;
  const parts = numbers.split('.').length;
  const readComparableParts = (tag: string): number[] | undefined => {
    const match = TAG_SHAPE.exec(tag);
    if (!match) return undefined;
    if (match[1] !== prefix || (match[3] ?? '') !== suffix) return undefined;
    const values = (match[2] ?? '').split('.').map(Number);
    return values.length === parts ? values : undefined;
  };
  let best: { tag: string; values: number[] } | undefined;
  for (const tag of tags) {
    const values = readComparableParts(tag);
    if (values && (!best || compareVersionParts(values, best.values) > 0)) best = { tag, values };
  }
  return best?.tag;
}
