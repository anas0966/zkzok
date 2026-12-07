/**
 * Vite config of the component gallery (dev: `pnpm gallery`, build: `pnpm gallery:build`).
 * Playwright serves the built gallery on 127.0.0.1:4310 (see playwright.config.ts).
 */
import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';

export default defineConfig({
  root: import.meta.dirname,
  // Relative asset URLs, so the built gallery also works from a sub-path or a static host.
  base: './',
  plugins: [react(), tailwindcss()],
  build: { outDir: 'dist', emptyOutDir: true },
  server: { host: '127.0.0.1', port: 4310, strictPort: true },
  preview: { host: '127.0.0.1', port: 4310, strictPort: true },
});
