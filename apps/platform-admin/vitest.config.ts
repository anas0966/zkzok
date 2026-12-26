import react from '@vitejs/plugin-react';
import { defineConfig } from 'vitest/config';

export default defineConfig({
  plugins: [react()],
  test: {
    include: ['test/**/*.test.{ts,tsx}'],
    environment: 'jsdom',
    setupFiles: ['@zkzok/testing/dom-setup'],
    // Pothos and the platform schema's own graphql must be one copy: Pothos is bundled with it.
    server: { deps: { inline: [/@pothos\//u] } },
  },
});
