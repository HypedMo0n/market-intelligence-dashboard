/**
 * Two projects with different environments:
 *
 *  - `unit` runs the pure domain layer under plain Node. It is fast, has no
 *    React Native transform, and is what the whole business-logic suite uses.
 *  - `component` runs UI and integration tests under `jest-expo`.
 *
 * Keeping the domain out of the RN environment is deliberate: the rules that
 * decide what leaves the device should not depend on a bundler being healthy.
 */
module.exports = {
  projects: [
    {
      displayName: 'unit',
      testEnvironment: 'node',
      testMatch: ['<rootDir>/src/core/**/*.test.ts', '<rootDir>/tests/unit/**/*.test.ts'],
      transform: {
        '^.+\\.[jt]sx?$': ['babel-jest', { configFile: './babel.config.test.js' }],
      },
      moduleNameMapper: {
        '^@/(.*)$': '<rootDir>/src/$1',
        '^@core/(.*)$': '<rootDir>/src/core/$1',
      },
    },
    {
      displayName: 'integration',
      testEnvironment: 'node',
      testMatch: ['<rootDir>/tests/integration/**/*.test.ts'],
      transform: {
        '^.+\\.[jt]sx?$': ['babel-jest', { configFile: './babel.config.test.js' }],
      },
      moduleNameMapper: {
        '^@/(.*)$': '<rootDir>/src/$1',
        '^@core/(.*)$': '<rootDir>/src/core/$1',
      },
      setupFilesAfterEnv: ['<rootDir>/tests/setup/integration.ts'],
    },
    {
      displayName: 'component',
      preset: 'jest-expo',
      testMatch: ['<rootDir>/tests/component/**/*.test.tsx'],
      moduleNameMapper: {
        '^@/(.*)$': '<rootDir>/src/$1',
        '^@core/(.*)$': '<rootDir>/src/core/$1',
      },
      setupFilesAfterEnv: ['<rootDir>/tests/setup/component.ts'],
      transformIgnorePatterns: [
        'node_modules/(?!((jest-)?react-native|@react-native(-community)?|expo(nent)?|@expo(nent)?/.*|@expo-google-fonts/.*|react-navigation|@react-navigation/.*|@sentry/react-native|native-base|react-native-svg|posthog-react-native))',
      ],
    },
  ],
  collectCoverageFrom: ['src/core/**/*.ts', '!src/core/**/*.test.ts'],
};
