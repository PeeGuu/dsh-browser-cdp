// @ts-check
import eslint from '@eslint/js'
import tseslint from 'typescript-eslint'
import globals from 'globals'

export default tseslint.config(
  { ignores: ['node_modules/', 'lib/', 'dist/', 'runtime/', 'coverage/'] },
  eslint.configs.recommended,
  ...tseslint.configs.recommended,
  { files: ['**/*.js', '**/*.mjs', '**/*.cjs'], languageOptions: { globals: globals.node } },
  { files: ['tests/**'], languageOptions: { globals: globals.node } },
  {
    rules: {
      // 约定：以 `_` 起头的形参是刻意不用的占位（测试桩对齐真实签名却不消费的参数）。
      '@typescript-eslint/no-unused-vars': ['error', { argsIgnorePattern: '^_' }],
    },
  },
)
