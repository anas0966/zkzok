/**
 * Finishes the site's build (P5-13): writes `dist/_headers` with the policy for this build's
 * API and admin addresses, and moves the English 404 page to `en/404.html`, where Cloudflare
 * looks for the nearest 404 page (Astro builds it as `en/404/index.html`).
 * @module site
 */
import { renameSync, rmdirSync, writeFileSync } from 'node:fs';
import { readSiteConfig } from '../src/lib/site-config.ts';
import { buildSiteHeadersFile } from '../src/lib/site-headers.ts';

const dist = new URL('../dist/', import.meta.url);
writeFileSync(new URL('_headers', dist), buildSiteHeadersFile(readSiteConfig(process.env)));
renameSync(new URL('en/404/index.html', dist), new URL('en/404.html', dist));
rmdirSync(new URL('en/404/', dist));
