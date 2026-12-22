import js from '@eslint/js';
import tseslint from 'typescript-eslint';

import nextPlugin from '@next/eslint-plugin-next';

import importPlugin from 'eslint-plugin-import';
import unusedImports from 'eslint-plugin-unused-imports';
import reactHooks from 'eslint-plugin-react-hooks';
import jsxA11y from 'eslint-plugin-jsx-a11y';

import globals from 'globals';
import prettier from 'eslint-config-prettier';

export default tseslint.config(
  {
    ignores: [
      '**/.next/**',
      '**/out/**',
      '**/build/**',
      '**/dist/**',
      '**/coverage/**',
      'node_modules/**',

      '*.config.js',
      '*.config.mjs',

      '**/*.generated.*',
      '**/generated/**',

      'e2e/report/**',
      'test-results/**',

      '.claude/**',
    ],
  },

  js.configs.recommended,

  ...tseslint.configs.strictTypeChecked,
  ...tseslint.configs.stylisticTypeChecked,

  {
    plugins: {
      '@next/next': nextPlugin,
    },

    rules: {
      ...nextPlugin.configs.recommended.rules,
      ...nextPlugin.configs['core-web-vitals'].rules,
    },
  },

  {
    files: ['**/*.{ts,tsx,js,jsx,mts,cts}'],

    languageOptions: {
      parser: tseslint.parser,

      parserOptions: {
        project: true,
        tsconfigRootDir: import.meta.dirname,
      },

      globals: {
        ...globals.browser,
        ...globals.node,
      },
    },

    plugins: {
      '@typescript-eslint': tseslint.plugin,

      import: importPlugin,

      'unused-imports': unusedImports,

      'react-hooks': reactHooks,

      'jsx-a11y': jsxA11y,
    },

    settings: {
      react: {
        version: 'detect',
      },

      'import/resolver': {
        typescript: true,
      },
    },

    rules: {
      '@typescript-eslint/no-unused-vars': 'off',

      'unused-imports/no-unused-imports': 'error',

      'unused-imports/no-unused-vars': [
        'warn',
        {
          vars: 'all',
          varsIgnorePattern: '^_',

          args: 'after-used',
          argsIgnorePattern: '^_',

          ignoreRestSiblings: true,
        },
      ],

      '@typescript-eslint/no-explicit-any': 'warn',

      '@typescript-eslint/consistent-type-imports': [
        'error',
        {
          prefer: 'type-imports',
          fixStyle: 'inline-type-imports',
        },
      ],

      '@typescript-eslint/no-floating-promises': 'error',
      '@typescript-eslint/restrict-template-expressions': [
        'error',
        {
          allowNumber: true,
          allowAny: false,
          allowBoolean: false,
          allowNullish: false,
          allowRegExp: false,
          allowNever: false,
        },
      ],

      '@typescript-eslint/await-thenable': 'error',

      '@typescript-eslint/prefer-nullish-coalescing': 'error',

      '@typescript-eslint/prefer-optional-chain': 'error',

      '@typescript-eslint/consistent-type-definitions': ['error', 'interface'],

      'react-hooks/rules-of-hooks': 'error',

      'react-hooks/exhaustive-deps': 'warn',

      'import/order': [
        'error',
        {
          groups: [
            'builtin',
            'external',
            'internal',
            ['parent', 'sibling', 'index'],
            'type',
          ],

          pathGroups: [
            {
              pattern: '@/**',
              group: 'internal',
            },
          ],

          alphabetize: {
            order: 'asc',
            caseInsensitive: true,
          },

          'newlines-between': 'always',
        },
      ],

      'import/no-duplicates': 'error',

      'import/newline-after-import': [
        'error',
        {
          count: 1,
        },
      ],

      'jsx-a11y/alt-text': 'warn',

      'jsx-a11y/anchor-is-valid': 'error',

      eqeqeq: ['error', 'always', { null: 'ignore' }],

      curly: ['error', 'all'],

      'no-console':
        process.env.NODE_ENV === 'production'
          ? ['warn', { allow: ['warn', 'error'] }]
          : 'off',

      'no-debugger': process.env.NODE_ENV === 'production' ? 'error' : 'warn',

      'prefer-const': 'error',

      'object-shorthand': ['error', 'always'],

      'prefer-template': 'error',

      'arrow-body-style': ['error', 'as-needed'],

      '@next/next/no-img-element': 'warn',

      '@next/next/no-html-link-for-pages': 'off',
    },
  },

  {
    files: ['backend/**/*.{ts,js}'],
    languageOptions: {
      parserOptions: {
        project: './backend/tsconfig.eslint.json',
        tsconfigRootDir: import.meta.dirname,
      },
    },
  },

  {
    files: ['**/*.{mjs,cjs}'],
    ...tseslint.configs.disableTypeChecked,
    languageOptions: {
      ...tseslint.configs.disableTypeChecked.languageOptions,
      globals: {
        ...globals.node,
      },
    },
  },
  {
    files: ['**/*.cjs'],
    languageOptions: { sourceType: 'commonjs' },
    rules: { '@typescript-eslint/no-require-imports': 'off' },
  },

  prettier,
);
