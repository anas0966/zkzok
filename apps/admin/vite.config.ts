/**
 * Vite config of the merchant admin. In development and preview, `/api/*` is proxied to the
 * API on 127.0.0.1:3000 (prefix removed), so the browser talks to one origin.
 */
import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';
import { ADMIN_SECURITY_HEADERS } from './src/security-headers.ts';

/** Local API address and the proxy that reaches it. */
const API_PROXY = {
  '/api': {
    target: 'http://127.0.0.1:3000',
    rewrite: (path: string) => path.replace(/^\/api/, ''),
  },
};

/**
 * Framework code in its own chunks: it changes far less often than the admin, so browsers keep
 * it cached across releases (and no chunk passes the size warning).
 */
const VENDOR_GROUPS = [
  { name: 'react', test: /node_modules[\\/](react|react-dom|scheduler)[\\/]/u },
  { name: 'tanstack', test: /node_modules[\\/]@tanstack[\\/]/u },
  {
    name: 'ui-vendor',
    test: /node_modules[\\/](@radix-ui|@floating-ui|lucide-react|tailwind-merge)[\\/]/u,
  },
];

export default defineConfig({
  plugins: [react(), tailwindcss()],
  build: { rolldownOptions: { output: { codeSplitting: { groups: VENDOR_GROUPS } } } },
  server: { host: '127.0.0.1', port: 4320, strictPort: true, proxy: API_PROXY },
  // Served like production, with its security headers (P1-10).
  preview: {
    host: '127.0.0.1',
    port: 4320,
    strictPort: true,
    proxy: API_PROXY,
    headers: ADMIN_SECURITY_HEADERS,
  },
});
