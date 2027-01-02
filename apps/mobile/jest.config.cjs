/**
 * Jest for the phone app (ADR-0037): Expo's preset runs the screens as React Native would,
 * with the native modules mocked. pnpm keeps packages under `node_modules/.pnpm`, so the
 * list of packages to transform allows that folder in front of each name.
 * @module mobile
 */
const TRANSFORMED = [
  '(jest-)?react-native',
  '@react-native(-community)?',
  'expo(nent)?',
  '@expo(nent)?',
  'expo-[a-z-]+',
  '@expo-google-fonts',
  'react-navigation',
  '@react-navigation',
  'intl-messageformat',
  '@formatjs',
  'standard-navigation',
  'react-native-svg',
];

module.exports = {
  preset: 'jest-expo',
  roots: ['<rootDir>/test'],
  restoreMocks: true,
  setupFiles: ['<rootDir>/test/setup.ts'],
  transformIgnorePatterns: [`node_modules/(?!(?:\\.pnpm/)?(${TRANSFORMED.join('|')}))`],
  // One React for everything, the app's (19.3.0, what React Native needs): a shared package's
  // own dev copy would be a second React (metro.config.js does the same for the bundle).
  moduleNameMapper: {
    '^react$': '<rootDir>/node_modules/react',
    '^react/(.*)$': '<rootDir>/node_modules/react/$1',
    // The icons' "react-native" export is an ES module Jest cannot load; its CommonJS build is
    // the same icons.
    '^lucide-react-native$':
      '<rootDir>/node_modules/lucide-react-native/dist/cjs/lucide-react-native.js',
  },
  collectCoverageFrom: ['src/**/*.{ts,tsx}', '!src/theme/tokens.ts'],
  coverageThreshold: { global: { lines: 80, functions: 80, branches: 80, statements: 80 } },
  coverageReporters: ['text-summary'],
};
