/**
 * Tests live in one tree at `tests/`, mirroring `src/`. See AGENTS.md.
 * `jest-expo` supplies the React Native transform and module resolution.
 */
const expoPreset = require('jest-expo/jest-preset');

// Wallet and Phoenix dependencies can resolve to ESM under React Native's Jest conditions.
// Extend jest-expo's list so its native modules keep their existing transforms.
const ESM_SCOPES = ['@ellipsis-labs', '@noble', '@scure', '@solana', 'jayson', 'rpc-websockets', 'uuid'];

const transformIgnorePatterns = (
  expoPreset.transformIgnorePatterns ?? ['node_modules/']
).map((pattern) =>
  pattern.includes('node_modules/(?!')
    ? pattern.replace('node_modules/(?!', `node_modules/(?!${ESM_SCOPES.join('|')}|`)
    : pattern,
);

module.exports = {
  preset: 'jest-expo',
  roots: ['<rootDir>/tests'],
  testMatch: ['**/*.test.ts', '**/*.test.tsx'],
  moduleNameMapper: {
    '^@/(.*)$': '<rootDir>/src/$1',
    // This package has no React Native or default export condition.
    '^rpc-websockets$': require.resolve('rpc-websockets'),
  },
  transform: {
    ...expoPreset.transform,
    '\\.mjs$': expoPreset.transform['\\.[jt]sx?$'],
  },
  transformIgnorePatterns,
  clearMocks: true,
  restoreMocks: true,
};
