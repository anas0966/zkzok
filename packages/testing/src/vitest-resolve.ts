/**
 * Vitest resolution of `graphql` that matches Node's at run time. graphql 17 ships a
 * `development` build Vite would pick for the files it transforms, while Node loads the
 * regular build for packages it imports itself (Pothos, Yoga): two copies of graphql in one
 * process break every schema ("from another module or realm"). Only `graphql` is aliased;
 * every other package keeps its normal resolution.
 * @module testing
 */
import { createRequire } from 'node:module';
import { join } from 'node:path';

/**
 * Builds the config fragment for a package that uses GraphQL.
 *
 * @param packageDirectory - The package's folder (its `import.meta.dirname` in the config).
 * @returns `resolve.alias` sending `graphql` to the file Node resolves for that package.
 */
export function createNodeAlignedResolve(packageDirectory: string): {
  resolve: { alias: { find: RegExp; replacement: string }[] };
} {
  const resolveFromPackage = createRequire(join(packageDirectory, 'package.json'));
  return {
    resolve: { alias: [{ find: /^graphql$/, replacement: resolveFromPackage.resolve('graphql') }] },
  };
}
