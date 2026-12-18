/**
 * `pnpm islands` builds the default theme's islands; `--check` (in `pnpm check`) fails when
 * `islands.json` lags the sources or the islands pass the budget (P3-05a, ADR-0021). wrangler
 * runs the build before `dev` and every deploy (`build.command`).
 * @module storefront
 */
import { join } from 'node:path';
import { buildIslands, checkIslandManifest, type IslandFolders } from './islands.ts';
import { STOREFRONT_FOLDER } from './wrangler.ts';

const folders: IslandFolders = {
  source: join(STOREFRONT_FOLDER, 'themes', 'default', 'islands'),
  manifest: join(STOREFRONT_FOLDER, 'themes', 'default', 'islands.json'),
  output: join(STOREFRONT_FOLDER, 'public', 'islands'),
};

if (process.argv.includes('--check')) {
  const problems = await checkIslandManifest(folders);
  for (const problem of problems) console.error(`✗ ${problem}`);
  if (problems.length > 0) process.exitCode = 1;
  else console.warn('✓ Islands are up to date and within budget.');
} else {
  const manifest = await buildIslands(folders);
  console.warn(`✓ Built ${String(Object.keys(manifest).length)} islands.`);
}
