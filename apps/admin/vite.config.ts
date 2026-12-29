/**
 * Vite config of the merchant admin. In development and preview, `/api/*` is proxied to the
 * API on 127.0.0.1:3000 (prefix removed), so the browser talks to one origin.
 */
import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import { existsSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { compileMessageCatalog } from '@zkzok/i18n';
import { defineConfig, type Plugin, type Rolldown } from 'vite';
import {
  buildAdminSecurityHeaders,
  readMediaOrigins,
  readStorefrontFrameSources,
} from './src/security-headers.ts';

// The media origins and the framed storefronts (P3-06a) the preview's policy allows come from
// the repository's .env (CI copies it from .env.example); variables already set win.
const ENV_FILE = new URL('../../.env', import.meta.url);
if (existsSync(ENV_FILE)) process.loadEnvFile(ENV_FILE);

/**
 * The translation catalogs the admin imports: its own, the shared ones, and its sections'
 * (`messages/<section>/<locale>.json`, loaded with their routes).
 */
const MESSAGE_CATALOG = /[\\/]messages[\\/](?:[a-z-]+[\\/])?(ar|en)\.json$/u;

/**
 * Parses the translation catalogs at build time, so the browser gets syntax trees and no
 * ICU parser (P1-11: first-load budget). A broken message stops the build.
 *
 * @returns The Vite plugin.
 * @see compileMessageCatalog - the parsing.
 */
function createMessageCompilerPlugin(): Plugin {
  return {
    name: 'zkzok:precompile-message-catalogs',
    enforce: 'pre',
    async transform(_code, id) {
      if (!MESSAGE_CATALOG.test(id)) return null;
      const catalog = JSON.parse(await readFile(id, 'utf8')) as Record<string, string>;
      // Still JSON: Vite's own JSON plugin turns it into a module next.
      return { code: JSON.stringify(compileMessageCatalog(catalog)), map: null };
    },
  };
}

/** The module that picks the starting language and requests its messages (`initial-catalog.ts`). */
const EARLY_CATALOG_ENTRY = 'src/initial-catalog.ts';

/**
 * Makes the starting-language module its own entry, loaded from the top of the page. A module
 * runs only once its whole import graph has downloaded, so inside the app's entry the
 * messages request waited for all of the app's code (about 1.3 s on a slow phone); as a small
 * entry of its own it leaves with the page, and the app's entry reuses it (P3-01).
 *
 * @returns The Vite plugin (build only; the dev server loads modules one by one anyway).
 * @see createMessageCompilerPlugin - what those messages are compiled to.
 */
function createEarlyCatalogEntryPlugin(): Plugin {
  return {
    name: 'zkzok:early-catalog-entry',
    apply: 'build',
    buildStart() {
      this.emitFile({ type: 'chunk', id: EARLY_CATALOG_ENTRY, name: 'initial-catalog' });
    },
    transformIndexHtml: {
      order: 'post',
      handler(_html, { bundle }) {
        const entry = Object.values(bundle ?? {}).find(
          (output) =>
            output.type === 'chunk' &&
            output.isEntry &&
            output.facadeModuleId?.endsWith(EARLY_CATALOG_ENTRY) === true,
        );
        if (!entry) throw new Error(`${EARLY_CATALOG_ENTRY} was not built as an entry`);
        return [
          {
            tag: 'script',
            attrs: { type: 'module', crossorigin: true, src: `/${entry.fileName}` },
            injectTo: 'head-prepend',
          },
        ];
      },
    },
  };
}

/** Every catalog is precompiled, so the parser is replaced by FormatJS's parser-free entry. */
const PARSER_ALIAS = [
  {
    find: /^@formatjs\/icu-messageformat-parser$/u,
    replacement: '@formatjs/icu-messageformat-parser/no-parser.js',
  },
];

/** Local API address and the proxy that reaches it. */
const API_PROXY = {
  '/api': {
    target: 'http://127.0.0.1:3000',
    rewrite: (path: string) => path.replace(/^\/api/, ''),
  },
};

/**
 * Framework code in its own chunks: it changes far less often than the admin, so browsers keep
 * it cached across releases (and no chunk passes the size warning). Only code every screen
 * needs is grouped: a group is loaded whole, so grouping the UI libraries would pull every
 * screen's components into the first load (P1-11).
 */
const VENDOR_GROUPS = [
  { name: 'react', test: /node_modules[\\/](react|react-dom|scheduler)[\\/]/u },
  { name: 'tanstack', test: /node_modules[\\/]@tanstack[\\/]/u },
  {
    // Components the account screens share and the shell never uses: one request for any
    // screen instead of one per component (P1-11: each costs a round trip on mobile).
    name: 'screens-ui',
    test: /packages[\\/]ui[\\/]src[\\/]components[\\/](card|table|input|dialog|select|textarea|tabs|progress|skeleton)\.tsx$|node_modules[\\/]@radix-ui[\\/](react-dialog|react-select|react-tabs|react-progress)[\\/]/u,
  },
];

/** The early-catalog entry's module id, as the bundler sees it. */
const EARLY_CATALOG_MODULE_ID = fileURLToPath(new URL(EARLY_CATALOG_ENTRY, import.meta.url));

/**
 * Tells whether the early-catalog entry loads a module statically (or is it). Such modules
 * stay out of the first-load chunks: if they were merged into the app's entry, the early entry
 * would have to wait for the app's code again (P3-01).
 *
 * @param moduleId - The module to check.
 * @param ctx - The bundler's view of the module graph during chunking.
 * @returns Whether the module is in the early entry's static import graph.
 * @see createEarlyCatalogEntryPlugin - the early entry.
 */
function isEarlyCatalogModule(moduleId: string, ctx: Rolldown.ChunkingContext): boolean {
  // A small graph (four modules today), walked again for each module: no state to go stale.
  const seen = new Set<string>();
  const queue = [EARLY_CATALOG_MODULE_ID];
  for (let id = queue.pop(); id !== undefined; id = queue.pop()) {
    if (seen.has(id)) continue;
    if (id === moduleId) return true;
    seen.add(id);
    queue.push(...(ctx.getModuleInfo(id)?.importedIds ?? []));
  }
  return false;
}

/**
 * Names the chunk of a module the page loads up front (and that no vendor group took): the
 * admin's own code goes into its entry chunk (`app`, which the bundler merges into the entry),
 * the libraries into `libs`. Without it, Vite 8.4.4 splits the shared parts of the first load
 * into about 20 small chunks, each gzipped on its own (P3-01b, ADR-0023).
 *
 * @param moduleId - A module of the first load.
 * @param ctx - The bundler's view of the module graph during chunking.
 * @returns The chunk's name, or `null` for the early entry's own modules.
 * @see isEarlyCatalogModule - what stays out.
 */
function chooseFirstLoadChunk(moduleId: string, ctx: Rolldown.ChunkingContext): string | null {
  if (isEarlyCatalogModule(moduleId, ctx)) return null;
  // Libraries apart, so the entry imports them and never the other way around.
  return /[\\/]node_modules[\\/]/u.test(moduleId) ? 'libs' : 'app';
}

/**
 * How the build splits the admin: the vendor groups first, then everything else the page loads
 * up front (`$initial`: imported statically from an entry) in two chunks. Screens loaded with
 * their routes keep the bundler's own splitting.
 */
const CHUNK_GROUPS: Rolldown.CodeSplittingGroup[] = [
  ...VENDOR_GROUPS,
  { name: chooseFirstLoadChunk, tags: ['$initial'] },
];

/**
 * Keeps every font a file: the policy allows fonts from 'self' only, and Vite would inline a
 * file under 4 KB as data: (fontsource 6 ships such a small Arabic subset).
 *
 * @param file - The asset's path.
 * @returns `false` for a font, otherwise Vite's own choice.
 */
function shouldInlineAsset(file: string): false | undefined {
  return file.endsWith('.woff2') ? false : undefined;
}

export default defineConfig({
  plugins: [createMessageCompilerPlugin(), createEarlyCatalogEntryPlugin(), react(), tailwindcss()],
  resolve: { alias: PARSER_ALIAS },
  build: {
    assetsInlineLimit: shouldInlineAsset,
    rolldownOptions: {
      output: { codeSplitting: { groups: CHUNK_GROUPS, includeDependenciesRecursively: false } },
    },
  },
  server: { host: '127.0.0.1', port: 4320, strictPort: true, proxy: API_PROXY },
  // Served like production, with its security headers (P1-10).
  preview: {
    host: '127.0.0.1',
    port: 4320,
    strictPort: true,
    proxy: API_PROXY,
    headers: buildAdminSecurityHeaders(
      readMediaOrigins(process.env),
      readStorefrontFrameSources(process.env),
    ),
  },
});
