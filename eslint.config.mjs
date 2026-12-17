import js from '@eslint/js';
import globals from 'globals';
import tseslint from 'typescript-eslint';

export default tseslint.config(
  {
    ignores: [
      '**/dist/**',
      '**/node_modules/**',
      'coverage/**',
      'tmp/**',
      '_staging/**',
      'data/showcase/campaigns/*/generations/*/seats/**',
      'data/showcase/series/**',
      'data/showcase/.*-checkpoint/**',
      'data/base-strategies/**',
      'broadcast-kit/**',
      'worlds-pv/**',
      'bp-studio/**',
      '.agents/**',
    ],
  },
  js.configs.recommended,
  ...tseslint.configs.recommended,
  { files: ['**/*.mjs'], languageOptions: { globals: globals.node } },
);
