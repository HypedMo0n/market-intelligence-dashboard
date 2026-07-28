const expoConfig = require('eslint-config-expo/flat');

/**
 * Trace lint configuration.
 *
 * Beyond the Expo defaults, two project-specific rules are enforced:
 *
 *  1. The domain layer (`src/core`) may not import React Native or Expo. That
 *     boundary is what lets the security-critical logic run and be tested
 *     outside a bundler.
 *  2. Nothing may import the analytics or crash clients directly — both must go
 *     through their scrubbing modules.
 */
module.exports = [
  ...expoConfig,
  {
    ignores: ['dist/*', 'ios/*', 'android/*', '.expo/*', 'node_modules/*', 'modules/**/android/*'],
  },
  {
    files: ['src/core/**/*.ts'],
    rules: {
      'no-restricted-imports': [
        'error',
        {
          patterns: [
            {
              group: ['react-native', 'react-native/*', 'expo', 'expo-*', '@expo/*', 'react'],
              message:
                'src/core must stay free of React Native and Expo so the domain layer runs under plain Node. Put platform code in src/services.',
            },
          ],
        },
      ],
    },
  },
  {
    files: ['src/**/*.{ts,tsx}', 'app/**/*.{ts,tsx}'],
    ignores: ['src/services/analytics/**', 'src/services/crash/**'],
    rules: {
      'no-restricted-imports': [
        'error',
        {
          paths: [
            {
              name: 'posthog-react-native',
              message: 'Use src/services/analytics, which enforces the event allowlist.',
            },
            {
              name: '@sentry/react-native',
              message: 'Use src/services/crash, which scrubs financial and personal data first.',
            },
          ],
        },
      ],
    },
  },
  {
    files: ['**/*.test.ts', '**/*.test.tsx', 'tests/**/*.ts'],
    rules: {
      'no-restricted-imports': 'off',
      // Jest module factories must use require(): they are hoisted above the
      // import statements, so an ESM import is not in scope inside them.
      '@typescript-eslint/no-require-imports': 'off',
    },
  },
];
