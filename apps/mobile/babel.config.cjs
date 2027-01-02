/**
 * Babel for Metro and Jest: Expo's preset (TypeScript, JSX, the router).
 * @module mobile
 */
module.exports = function configureBabel(api) {
  api.cache(true);
  return { presets: ['babel-preset-expo'] };
};
