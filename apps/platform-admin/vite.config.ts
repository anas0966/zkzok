/**
 * Vite config of the platform admin (P5-04, ADR-0029): on 127.0.0.1:4340, with `/api/*`
 * proxied to the API on 127.0.0.1:3000 (prefix removed), so the browser talks to one origin.
 * Staff only, so no first-load budget: the messages are parsed in the browser.
 */
import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';

/** Local API address and the proxy that reaches it. */
const API_PROXY = {
  '/api': {
    target: 'http://127.0.0.1:3000',
    rewrite: (path: string) => path.replace(/^\/api/, ''),
  },
};

/** The platform admin is never framed, and sends no referrer to the documents it opens. */
const SECURITY_HEADERS = {
  'x-frame-options': 'DENY',
  'referrer-policy': 'no-referrer',
  'x-content-type-options': 'nosniff',
};

export default defineConfig({
  plugins: [react(), tailwindcss()],
  server: { host: '127.0.0.1', port: 4340, strictPort: true, proxy: API_PROXY },
  preview: {
    host: '127.0.0.1',
    port: 4340,
    strictPort: true,
    proxy: API_PROXY,
    headers: SECURITY_HEADERS,
  },
});
