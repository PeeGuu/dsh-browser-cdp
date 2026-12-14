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
      '@typescript-eslint/no-unused-vars': ['error', { argsIgnorePattern: '^_', varsIgnorePattern: '^_' }],
    },
  },

  {
    // 历史遗留：src/client/index.ts 是手写的 ES5 客户端大包（6.3k 行，tsconfig.client.json 里
    // 单独用 strict:false 编译）。它整篇与未类型化的 DOM/宿主胶水对接：显式 any 是既有接口，
    // 大量空语句/自引用别名都在这份 2019 年风格的代码里。逐条改造的收益远低于风险，
    // 因此只对这一个文件关闭这四条；新客户端代码放独立模块（同名规则全开）。
    files: ['src/client/index.ts'],
    rules: {
      '@typescript-eslint/no-explicit-any': 'off',
      '@typescript-eslint/no-unused-vars': 'off',
      '@typescript-eslint/no-this-alias': 'off',
      'no-empty': 'off',
      'no-useless-assignment': 'off',
    },
  },
)
