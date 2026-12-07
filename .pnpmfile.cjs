// pnpm hooks (P1-02). Better Auth lists drizzle-kit and vitest as optional peers for its
// CLI and test helpers, which zkzok never uses; resolved anyway, they pulled drizzle-kit
// and an old esbuild binary into the API image (Trivy: Go stdlib CVEs). Dropping those two
// peers keeps them development-only.
'use strict';

/** Peers removed from Better Auth packages: unused tooling, not runtime. */
const UNUSED_BETTER_AUTH_PEERS = ['drizzle-kit', 'vitest'];

/**
 * Removes Better Auth's tooling peers before pnpm resolves them.
 *
 * @param {Record<string, any>} manifest - A package's manifest.
 * @returns {Record<string, any>} The manifest, edited for Better Auth packages.
 */
function readPackage(manifest) {
  if (manifest.name === 'better-auth' || manifest.name?.startsWith('@better-auth/')) {
    for (const peer of UNUSED_BETTER_AUTH_PEERS) {
      delete manifest.peerDependencies?.[peer];
      delete manifest.peerDependenciesMeta?.[peer];
    }
  }
  return manifest;
}

module.exports = { hooks: { readPackage } };
