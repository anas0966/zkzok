/**
 * Vite config of the merchant admin. In development and preview, `/api/*` is proxied to the
 * API on 127.0.0.1:3000 (prefix removed), so the browser talks to one origin.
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

export default defineConfig({
  plugins: [react(), tailwindcss()],
  server: { host: '127.0.0.1', port: 4320, strictPort: true, proxy: API_PROXY },
  preview: { host: '127.0.0.1', port: 4320, strictPort: true, proxy: API_PROXY },
});
