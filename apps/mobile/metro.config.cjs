/**
 * Metro in the monorepo (P6-01): it watches the workspace packages the app imports
 * (@zkzok/i18n) and always resolves React and React Native from the app, so a package's own
 * dev copy of React (19.3.1) never becomes a second React next to the one React Native
 * needs (19.3.0).
 * @module mobile
 */
const path = require('node:path');
const { getDefaultConfig } = require('expo/metro-config');

const appRoot = __dirname;
const repoRoot = path.resolve(appRoot, '../..');
const SINGLE_COPY = ['react', 'react-dom', 'react-native', 'react-native-web'];

const config = getDefaultConfig(appRoot);
config.watchFolders = [path.join(repoRoot, 'packages')];
config.resolver.nodeModulesPaths = [path.join(appRoot, 'node_modules')];
config.resolver.resolveRequest = (context, moduleName, platform) => {
  const base = moduleName.split('/')[0];
  if (SINGLE_COPY.includes(base)) {
    return context.resolveRequest(
      { ...context, originModulePath: path.join(appRoot, 'package.json') },
      moduleName,
      platform,
    );
  }
  return context.resolveRequest(context, moduleName, platform);
};

module.exports = config;
