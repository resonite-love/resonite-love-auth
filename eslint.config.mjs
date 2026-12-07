import js from '@eslint/js';
import tsPlugin from '@typescript-eslint/eslint-plugin';
import tsParser from '@typescript-eslint/parser';
import globals from 'globals';
import reactHooks from 'eslint-plugin-react-hooks';
import reactRefresh from 'eslint-plugin-react-refresh';

export default [
  {ignores: ['node_modules/**', 'build/**', 'front/dist/**', 'vendor/**']},
  {
    files: ['**/*.{js,cjs,mjs,ts,mts,tsx}'],
    languageOptions: {ecmaVersion: 'latest', sourceType: 'module', globals: globals.node},
    rules: js.configs.recommended.rules,
  },
  {
    files: ['**/*.{ts,mts,tsx}'],
    languageOptions: {parser: tsParser, parserOptions: {ecmaFeatures: {jsx: true}}},
    plugins: {'@typescript-eslint': tsPlugin},
    rules: {
      ...tsPlugin.configs['eslint-recommended'].overrides[0].rules,
      ...tsPlugin.configs.recommended.rules,
      '@typescript-eslint/no-explicit-any': 'off',
      '@typescript-eslint/no-unused-vars': ['error', {argsIgnorePattern: '^_', varsIgnorePattern: '^_'}],
    },
  },
  {
    files: ['front/**/*.{ts,tsx}'],
    languageOptions: {globals: globals.browser},
    plugins: {'react-hooks': reactHooks, 'react-refresh': reactRefresh},
    rules: {
      '@typescript-eslint/no-explicit-any': 'error',
      '@typescript-eslint/no-unused-vars': 'off',
      // Preserve the existing hook checks without enabling new compiler rules.
      'react-hooks/rules-of-hooks': 'error',
      'react-hooks/exhaustive-deps': 'warn',
      'react-refresh/only-export-components': ['warn', {allowConstantExport: true}],
    },
  },
  {files: ['**/*.cjs'], languageOptions: {sourceType: 'commonjs'}},
];
