import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { gzipSync } from 'node:zlib';
import { describe, expect, it } from 'vitest';
import { listInitialScripts, measureFirstLoad } from '../src/measure.ts';

// A fake build output: the page, its assets and Vite's manifest.
function createBuild(files: Record<string, string>, manifest: Record<string, unknown>): string {
  const dir = mkdtempSync(join(tmpdir(), 'budget-'));
  mkdirSync(join(dir, 'assets'));
  mkdirSync(join(dir, '.vite'));
  for (const [path, content] of Object.entries(files)) writeFileSync(join(dir, path), content);
  writeFileSync(join(dir, '.vite', 'manifest.json'), JSON.stringify(manifest));
  return dir;
}

const gz = (text: string) => gzipSync(text, { level: 9 }).length;

describe('first-load budget', () => {
  it('counts the entry and the preloaded scripts, not stylesheets or lazy chunks', () => {
    const html =
      '<script type="module" crossorigin src="/assets/index-a.js"></script>' +
      '<link rel="modulepreload" crossorigin href="/assets/react-b.js">' +
      '<link rel="stylesheet" href="/assets/index-c.css">';
    expect(listInitialScripts(html)).toEqual(['assets/index-a.js', 'assets/react-b.js']);
  });

  it('adds the larger language’s messages to the scripts', () => {
    const entry = 'console.log("entry");'.repeat(50);
    const arabic = JSON.stringify({ a: 'مرحبا بك في المتجر'.repeat(40) });
    const english = JSON.stringify({ a: 'Welcome'.repeat(5) });
    const dir = createBuild(
      {
        'index.html': '<script type="module" src="/assets/index.js"></script>',
        'assets/index.js': entry,
        'assets/lazy.js': 'not counted'.repeat(500),
        'assets/ar-1.js': arabic,
        'assets/ar-2.js': arabic,
        'assets/en-1.js': english,
      },
      {
        'messages/ar.json': { file: 'assets/ar-1.js', src: 'messages/ar.json' },
        '../../packages/i18n/src/messages/ar.json': {
          file: 'assets/ar-2.js',
          src: '../../packages/i18n/src/messages/ar.json',
        },
        'messages/en.json': { file: 'assets/en-1.js', src: 'messages/en.json' },
        'src/lazy.tsx': { file: 'assets/lazy.js', src: 'src/lazy.tsx' },
      },
    );
    expect(measureFirstLoad(dir)).toEqual({
      scriptBytes: gz(entry),
      messagesBytes: gz(arabic) * 2,
      messagesLocale: 'ar',
      totalBytes: gz(entry) + gz(arabic) * 2,
    });
  });
});
