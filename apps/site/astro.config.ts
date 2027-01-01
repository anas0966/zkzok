/**
 * Astro config of the platform site (P5-13, ADR-0036): static pages, React components drawn
 * at build time only, Tailwind for the design system. Locally on 127.0.0.1:4350.
 */
import react from '@astrojs/react';
import tailwindcss from '@tailwindcss/vite';
import { defineConfig } from 'astro/config';
import { readSiteConfig } from './src/lib/site-config.ts';

/**
 * Keeps every font and script a file: the policy allows 'self' files only, and Vite would
 * inline a small one as data: or into the page.
 *
 * @param file - The asset's path.
 * @returns `false` for a font or a script, otherwise Vite's own choice.
 */
function shouldInlineAsset(file: string): false | undefined {
  return /\.(woff2|js)$/u.test(file) ? false : undefined;
}

export default defineConfig({
  site: readSiteConfig(process.env).siteUrl,
  output: 'static',
  build: { format: 'directory', inlineStylesheets: 'never' },
  integrations: [react()],
  server: { host: '127.0.0.1', port: 4350 },
  devToolbar: { enabled: false },
  vite: {
    plugins: [tailwindcss()],
    build: { assetsInlineLimit: shouldInlineAsset },
  },
});
