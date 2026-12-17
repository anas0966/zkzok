/**
 * Copies the theme's fonts into the Worker's static assets (P3-04a): Noto Sans Arabic's
 * Arabic and Latin subsets, from the font package, so they are served from the store's own
 * origin (`font-src 'self'`). wrangler runs it before `dev` and every build
 * (`build.command`); the copies are not committed.
 * @module storefront
 */
import { copyFileSync, mkdirSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { STOREFRONT_FOLDER } from './wrangler.ts';

/** The font files the theme's `@font-face` rules name. */
const FONT_FILES = [
  'noto-sans-arabic-arabic-wght-normal.woff2',
  'noto-sans-arabic-latin-wght-normal.woff2',
] as const;

const fontPackage = dirname(
  createRequire(import.meta.url).resolve('@fontsource-variable/noto-sans-arabic/package.json'),
);
const target = join(STOREFRONT_FOLDER, 'public', 'fonts');
mkdirSync(target, { recursive: true });
for (const file of FONT_FILES) copyFileSync(join(fontPackage, 'files', file), join(target, file));
