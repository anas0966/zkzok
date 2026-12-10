/**
 * Measures what a browser downloads before the admin's first screen: the JavaScript the page
 * loads up front, plus one language's messages (the larger of the two), all gzipped
 * (P2-01, budget from the phase 0 gate).
 * @module bundle-budget
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { gzipSync } from 'node:zlib';

/** The admin's first-load budget: 200 KB (1 KB = 1000 bytes), gzipped. */
export const FIRST_LOAD_BUDGET_BYTES = 200_000;

/** Source files that hold a language's messages, e.g. `messages/ar.json`. */
const MESSAGES_SOURCE = /(?:^|\/)messages\/(?<locale>[a-z]{2})\.json$/u;

/** What the first load is made of, in gzipped bytes. */
export interface FirstLoadSize {
  /** JavaScript the page loads up front (entry and preloaded chunks). */
  readonly scriptBytes: number;
  /** The larger language's messages, loaded before the first render. */
  readonly messagesBytes: number;
  /** That language. */
  readonly messagesLocale: string | null;
  /** Both together. */
  readonly totalBytes: number;
}

/** One entry of Vite's build manifest. */
interface ManifestEntry {
  readonly file: string;
  readonly src?: string;
}

/**
 * Gzips a built file at the highest level, as a server would serve it.
 *
 * @param distDir - The build output.
 * @param file - Its path inside the output.
 * @returns The gzipped size in bytes.
 */
function measureGzippedFile(distDir: string, file: string): number {
  return gzipSync(readFileSync(join(distDir, file)), { level: 9 }).length;
}

/**
 * Lists the scripts `index.html` loads or preloads.
 *
 * @param html - The built page.
 * @returns Their paths inside the build output, without the leading slash.
 */
export function listInitialScripts(html: string): string[] {
  const found = new Set<string>();
  for (const match of html.matchAll(/<(?:script|link)\b[^>]*\b(?:src|href)="\/?([^"]+\.js)"/gu)) {
    if (match[1]) found.add(match[1]);
  }
  return [...found];
}

/**
 * Measures the first load of a built admin.
 *
 * @param distDir - The build output (with `index.html` and `.vite/manifest.json`).
 * @returns The sizes.
 * @throws Error when the page or the manifest is missing (build with `manifest: true`).
 * @see listInitialScripts - which scripts count.
 */
export function measureFirstLoad(distDir: string): FirstLoadSize {
  const html = readFileSync(join(distDir, 'index.html'), 'utf8');
  const manifest = JSON.parse(
    readFileSync(join(distDir, '.vite', 'manifest.json'), 'utf8'),
  ) as Record<string, ManifestEntry>;
  const scriptBytes = listInitialScripts(html).reduce(
    (sum, file) => sum + measureGzippedFile(distDir, file),
    0,
  );
  const perLocale = new Map<string, number>();
  for (const [source, entry] of Object.entries(manifest)) {
    const locale = MESSAGES_SOURCE.exec(entry.src ?? source)?.groups?.['locale'];
    if (!locale) continue;
    perLocale.set(locale, (perLocale.get(locale) ?? 0) + measureGzippedFile(distDir, entry.file));
  }
  const [messagesLocale, messagesBytes] = [...perLocale].sort((a, b) => b[1] - a[1])[0] ?? [
    null,
    0,
  ];
  return { scriptBytes, messagesBytes, messagesLocale, totalBytes: scriptBytes + messagesBytes };
}
