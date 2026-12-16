import js from '@eslint/js';
import globals from 'globals';
import tseslint from 'typescript-eslint';

export default tseslint.config(
  { ignores: ['**/dist/**', 'examples/*/android/**', 'examples/*/ios/**', '**/coverage/**', '**/node_modules/**', 'reports/**', 'test-results/**', 'playwright-report/**', '**/*.generated.ts'] },
  js.configs.recommended,
  ...tseslint.configs.recommended,
  {
    languageOptions: { globals: { ...globals.node, ...globals.browser } },
    rules: {
      '@typescript-eslint/no-unused-vars': ['error', { argsIgnorePattern: '^_', varsIgnorePattern: '^_', destructuredArrayIgnorePattern: '^_' }],
      '@typescript-eslint/no-explicit-any': 'error',
      'no-console': 'error',
    },
  },
  {
    // Engine packages must stay platform-independent (spec §2.1).
    files: ['packages/{config-schema,context-engine,frequency-controller,policy-engine,reward-engine,usage-engine,revenue-engine,house-ads}/src/**/*.ts'],
    rules: {
      'no-restricted-imports': ['error', { patterns: [
        { group: ['react', 'react-*', 'firebase', 'firebase/*', '@capacitor/*', '@capacitor-community/*', 'react-native', 'react-native-*', 'node:*', 'fs', 'path'], message: 'Engine packages must not depend on a platform, framework or provider.' },
      ] }],
      'no-restricted-globals': ['error', 'window', 'document', 'localStorage', 'navigator'],
    },
  },
  {
    files: ['tests/**/*.{ts,tsx}'],
    rules: { '@typescript-eslint/no-explicit-any': 'off', '@typescript-eslint/no-non-null-assertion': 'off' },
  },
  {
    files: ['tools/**/*.mjs', 'examples/**/scripts/**/*.mjs'],
    rules: { 'no-console': 'off' },
  },
);
